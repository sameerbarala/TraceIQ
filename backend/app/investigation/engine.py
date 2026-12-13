"""Investigation orchestration: collect → filter/redact → correlate → DER → Gemini → validate → diagnostics →
(optional extra round) → results. Every stage is persisted so the UI shows real progress."""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.registry import CHECKOUT_LATENCY_LIMIT_MS, CONFIGURED_EDGES, service_defs
from app.evidence import der
from app.evidence.candidates import build_candidates
from app.evidence.validation import validate
from app.gemini.client import GeminiError, LLMClient, get_llm
from app.gemini.pricing import estimate_cost
from app.gemini.prompts import SYSTEM_BASELINE, SYSTEM_TRACEIQ, build_prompt
from app.gemini.schemas import InvestigationOut
from app.investigation.diagnostics import finding, run_tool
from app.models import DiagnosticCheck, Evidence, Hypothesis, HypothesisEvidence, Incident, InvestigationRun, TelemetrySnapshot
from app.telemetry import sources

log = logging.getLogger("traceiq.engine")

STAGES = ["incident_accepted", "collecting_telemetry", "filtering_redacting", "correlating_events",
          "analyzing_dependencies", "communicating_with_gemini", "generating_hypotheses", "validating_evidence",
          "read_only_checks", "collecting_additional_evidence", "preparing_results", "awaiting_review"]


class Cancelled(Exception):
    pass


def now() -> datetime:
    return datetime.now(timezone.utc)


def set_stage(db: Session, run: InvestigationRun, stage: str, detail: str = "") -> None:
    db.commit()  # persist pending changes before re-reading the cancel flag
    db.refresh(run)
    if run.cancel_requested:
        raise Cancelled()
    run.stage = stage
    run.stage_log = [*run.stage_log, {"stage": stage, "at": now().isoformat(), "detail": detail[:500]}]
    db.commit()


# ------------------------------------------------------------------ snapshot (shared by TraceIQ and baseline)
def _ser(c: dict) -> dict:
    return {**c, "timestamp": c["timestamp"].isoformat() if c.get("timestamp") else None}


def _deser(c: dict) -> dict:
    return {**c, "timestamp": datetime.fromisoformat(c["timestamp"]) if c.get("timestamp") else None}


async def collect_snapshot(db: Session, inc: Incident, baseline: timedelta = timedelta(minutes=10)) -> TelemetrySnapshot:
    start, end = inc.window_start, inc.window_end
    pre = start - baseline  # pre-window baseline for anomaly detection
    logs, s_logs = sources.read_logs(start, end)
    metrics, s_metrics = await sources.collect_metrics(pre, end)
    err_traces, s_tr = await sources.search_traces(start, end, "api-gateway", errors_only=True, limit=25)
    slow_traces, s_tr2 = await sources.search_traces(start, end, "api-gateway", min_duration_ms=CHECKOUT_LATENCY_LIMIT_MS, limit=10)
    seen = {t["trace_id"] for t in err_traces}
    traces = [t for t in err_traces + [t for t in slow_traces if t["trace_id"] not in seen]
              if t.get("start") and start <= datetime.fromisoformat(t["start"]) <= end]
    health = await sources.check_health(service_defs())
    st = {"logs": s_logs.dict(), "metrics": s_metrics.dict(),
          "traces": {**s_tr.dict(), "items": len(traces), "detail": f"{sum(t['error'] for t in traces)} error, {sum(not t['error'] for t in traces)} slow"},
          "health": {"name": "health", "status": "ok", "detail": {k: v["status"] for k, v in health.items()}}}
    if s_tr.status == "unavailable":
        st["traces"]["status"] = "unavailable"
    # stale check: newest log line older than window end - 5 min while services should be logging
    if s_logs.latest and datetime.fromisoformat(s_logs.latest) < end - timedelta(minutes=5):
        st["logs"]["status"] = "stale" if s_logs.status == "empty" else s_logs.status
    cands = build_candidates(logs, metrics, traces, health, start)
    snap = TelemetrySnapshot(incident_id=inc.id, content={"source_status": st, "candidates": [_ser(c) for c in cands],
                                                          "collected_at": now().isoformat()})
    db.add(snap)
    db.commit()
    return snap


# ------------------------------------------------------------------ persistence helpers
def _persist_evidence(db: Session, run: InvestigationRun, items: list[dict], round_no: int) -> list[dict]:
    existing = db.scalars(select(Evidence).where(Evidence.run_id == run.id)).all()
    n = len(existing)
    out = []
    for c in items:
        n += 1
        code = f"E{n:03d}"
        content = c.get("content", {})
        e = Evidence(run_id=run.id, code=code, type=c["type"], source=c["source"], service=c.get("service"),
                     timestamp=c.get("timestamp"), trace_id=c.get("trace_id"), request_id=c.get("request_id"),
                     summary=c["summary"], content={**content, "_polarity": c["polarity"], "_severity": c["severity"]},
                     der_score=c.get("der_score", 0.0), der_factors=c.get("der_factors", {}), round=round_no,
                     sha256=hashlib.sha256(json.dumps([c["summary"], content], default=str, sort_keys=True).encode()).hexdigest())
        db.add(e)
        out.append({**c, "code": code})
    db.commit()
    return out


def _evidence_dicts(db: Session, run: InvestigationRun) -> list[dict]:
    rows = db.scalars(select(Evidence).where(Evidence.run_id == run.id).order_by(Evidence.code)).all()
    return [{"code": e.code, "type": e.type, "service": e.service, "timestamp": e.timestamp, "summary": e.summary,
             "trace_id": e.trace_id, "request_id": e.request_id,
             "content": {k: v for k, v in e.content.items() if not k.startswith("_")},
             "polarity": e.content.get("_polarity", "abnormal"), "severity": e.content.get("_severity", 0.5), "id": e.id}
            for e in rows]


def _account(run: InvestigationRun, in_tok: int, out_tok: int, calls: int, model: str) -> None:
    run.input_tokens += in_tok
    run.output_tokens += out_tok
    run.api_calls += calls
    run.model = model
    run.estimated_cost_usd = estimate_cost(run.input_tokens, run.output_tokens, run.model)


async def _ask(db: Session, run: InvestigationRun, llm: LLMClient, system: str, prompt: str) -> InvestigationOut:
    budget = get_settings().investigation_token_budget
    est = len(prompt) // 4
    if run.input_tokens + run.output_tokens + est > budget:
        raise GeminiError("budget_exhausted", f"Token budget {budget} would be exceeded (used "
                                              f"{run.input_tokens + run.output_tokens}, next prompt ≈{est})")
    try:
        res = await llm.generate(system, prompt, InvestigationOut)
    except GeminiError as e:
        usage = getattr(e, "usage", (0, 0, 1))
        _account(run, usage[0], usage[1], usage[2], llm.model)
        db.commit()
        raise
    _account(run, res.input_tokens, res.output_tokens, res.attempts, res.model)
    db.commit()
    return res.parsed



def _uncertainty(text: str, has_gaps: bool) -> str:
    if has_gaps and text.strip().lower().rstrip(".") in {"", "none", "n/a", "no uncertainty", "none remaining"}:
        return "Evidence validation or missing information leaves this conclusion open."
    return text


def _store_hypotheses(db: Session, run: InvestigationRun, out: InvestigationOut, evidence: list[dict], window) -> list[Hypothesis]:
    for old in db.scalars(select(Hypothesis).where(Hypothesis.run_id == run.id)):
        db.delete(old)
    db.flush()
    by_code = {e["code"]: e for e in evidence}
    hyps = []
    for i, h in enumerate(sorted(out.hypotheses, key=lambda x: x.rank), start=1):
        hd = h.model_dump(mode="json")
        v = validate(hd, evidence, window)
        hyp = Hypothesis(run_id=run.id, rank=i, component=hd["suspected_component"], category=hd["cause_category"],
                         description=hd["probable_cause"], reasoning=hd["reasoning_summary"],
                         uncertainty=_uncertainty(hd["uncertainty"], v["status"] != "supported" or bool(hd["missing_information"])),
                         missing_information=hd["missing_information"],
                         suggested_check=None if hd["suggested_check"] == "none" else f"{hd['suggested_check']}:{hd['suggested_check_target']}",
                         model_confidence=hd["model_confidence"], validation_status=v["status"], validation_details=v)
        for rel, items in (("supporting", v["supporting"]), ("contradicting", v["contradicting"])):
            for it in items:
                ev = by_code.get(it["code"].strip().upper())
                hyp.links.append(HypothesisEvidence(evidence_id=ev["id"] if ev else None, cited_code=it["code"][:16],
                                                    relation=rel, valid=it["valid"], check_notes=it["note"]))
        db.add(hyp)
        hyps.append(hyp)
    run.summary = out.investigation_summary
    run.missing_information = sorted({m for h in out.hypotheses for m in h.missing_information})[:20]
    has_gaps = (not hyps or hyps[0].validation_status != "supported" or bool(run.missing_information)
                or out.insufficient_evidence or out.needs_more_evidence)
    run.overall_uncertainty = _uncertainty(out.overall_uncertainty, has_gaps)
    db.commit()
    return hyps


async def _diagnose(db: Session, run: InvestigationRun, tool: str, target: str, by: str, round_no: int) -> dict:
    status, result, ms = await run_tool(tool, target)
    code = None
    if status != "rejected":
        polarity = {"attention": "abnormal", "normal": "normal"}.get(finding(status, result), "neutral")
        ev = _persist_evidence(db, run, [{
            "type": "diagnostic", "source": "diagnostic", "service": target, "timestamp": now(), "trace_id": None,
            "request_id": None, "severity": 0.9 if polarity == "abnormal" else 0.1, "polarity": polarity,
            "summary": f"diagnostic {tool}({target}) → {status}: {json.dumps(result, default=str)[:260]}",
            "content": {"tool": tool, "target": target, "status": status, "result": result},
            "der_score": 0.0, "der_factors": {"note": "diagnostic evidence is added directly, not DER-ranked"}}], round_no)
        code = ev[0]["code"]
    db.add(DiagnosticCheck(run_id=run.id, tool=tool, target=target, requested_by=by, status=status, result=result,
                           duration_ms=ms, evidence_code=code))
    db.commit()
    return {"tool": tool, "target": target, "status": status, "result": result, "evidence_id": code}


# ------------------------------------------------------------------ main entry
async def run_investigation(db: Session, run: InvestigationRun, llm: LLMClient | None = None) -> None:
    s = get_settings()
    inc = db.get(Incident, run.incident_id)
    window = (inc.window_start, inc.window_end)
    run.started_at = now()
    run.status = "running"
    db.commit()
    set_stage(db, run, "incident_accepted", f"incident #{inc.number}: {inc.title}")

    # 1-2 collection (or reuse frozen snapshot for evaluation / re-investigation)
    set_stage(db, run, "collecting_telemetry", "logs, metrics, traces, health")
    snap = db.get(TelemetrySnapshot, run.snapshot_id) if run.snapshot_id else None
    if snap is None:
        snap = await collect_snapshot(db, inc)
        run.snapshot_id = snap.id
    run.source_status = snap.content["source_status"]
    db.commit()
    cands = [_deser(c) for c in snap.content["candidates"]]
    set_stage(db, run, "filtering_redacting", f"{len(cands)} candidate evidence items after filtering and redaction")

    incident_ctx = {"title": inc.title, "description": inc.description, "affected_service": inc.affected_service,
                    "severity": inc.severity, "window_start": inc.window_start.isoformat(),
                    "window_end": inc.window_end.isoformat(), "observations": inc.observations}
    topology = {"services": [{"id": d["id"], "kind": d["kind"], "role": d["description"]} for d in service_defs()],
                "calls": [f"{a} -> {b}" for a, b in CONFIGURED_EDGES]}
    if run.mode == "baseline":
        # single prompt, same snapshot, chronological raw evidence, no DER / diagnostics / extra rounds
        set_stage(db, run, "correlating_events", "baseline: no correlation or ranking")
        pool = sorted(cands, key=lambda c: c["timestamp"] or now())[:150]
        evidence = _persist_evidence(db, run, pool, 1)
        set_stage(db, run, "communicating_with_gemini", f"baseline single prompt with {len(evidence)} items")
        llm = llm or get_llm()  # raises GeminiError(missing_key) when not configured
        out = await _ask(db, run, llm, SYSTEM_BASELINE, build_prompt(incident_ctx, topology, evidence, [], None, run.source_status, None))
        run.rounds = 1
        set_stage(db, run, "validating_evidence", "scoring references (does not alter baseline output)")
        _store_hypotheses(db, run, out, _evidence_dicts(db, run), window)
        _finish(db, run, out)
        return

    set_stage(db, run, "correlating_events", "grouping by trace ID, request ID, event and time")
    onset = der.onset_of(cands, inc.window_end)
    scored = der.score(cands, inc.affected_service, onset, (inc.window_end - inc.window_start).total_seconds())
    set_stage(db, run, "analyzing_dependencies", f"DER ranked {len(scored)} items; onset {onset.isoformat()}")
    selected = der.select(scored, s.investigation_max_evidence)
    _persist_evidence(db, run, selected, 1)

    # engine-initiated baseline checks (not model-driven)
    diags = []
    for tool, target in (("check_dependency_connectivity", inc.affected_service if inc.affected_service != "postgresql" else "payment-service"),
                         ("check_database_availability", "postgresql")):
        set_stage(db, run, "read_only_checks", f"{tool}({target})")
        diags.append(await _diagnose(db, run, tool, target, "engine", 1))

    previous = None
    feedback = run.reinvestigation_context
    out: InvestigationOut | None = None
    for round_no in range(1, s.investigation_max_rounds + 1):
        run.rounds = round_no
        evidence = _evidence_dicts(db, run)
        set_stage(db, run, "communicating_with_gemini", f"round {round_no}: {len(evidence)} evidence items")
        llm = llm or get_llm()  # raises GeminiError(missing_key) when not configured
        out = await _ask(db, run, llm, SYSTEM_TRACEIQ,
                         build_prompt(incident_ctx, topology, evidence, diags, previous, run.source_status, feedback))
        set_stage(db, run, "generating_hypotheses", f"{len(out.hypotheses)} hypotheses received")
        set_stage(db, run, "validating_evidence")
        hyps = _store_hypotheses(db, run, out, evidence, window)
        top = hyps[0] if hyps else None
        need_more = out.needs_more_evidence or (top is not None and top.validation_status not in ("supported",))
        if not need_more or round_no == s.investigation_max_rounds:
            break
        # bounded additional evidence: model-suggested allowlisted checks + next-ranked items for suspected components
        set_stage(db, run, "collecting_additional_evidence", "running suggested read-only checks")
        done = {(d["tool"], d["target"]) for d in diags}
        for h in out.hypotheses[:3]:
            if h.suggested_check.value != "none":
                key = (h.suggested_check.value, h.suggested_check_target.value)
                if key not in done:
                    done.add(key)
                    diags.append(await _diagnose(db, run, key[0], key[1], "model", round_no + 1))
        suspects = {h.suspected_component.value for h in out.hypotheses[:3]}
        chosen = {id(c) for c in selected}
        extra = [c for c in scored if id(c) not in chosen and c.get("service") in suspects][:10]
        if extra:
            _persist_evidence(db, run, extra, round_no + 1)
        previous = [h.model_dump(mode="json") for h in out.hypotheses]
    _finish(db, run, out)


def _finish(db: Session, run: InvestigationRun, out: InvestigationOut | None) -> None:
    set_stage(db, run, "preparing_results")
    hyps = db.scalars(select(Hypothesis).where(Hypothesis.run_id == run.id)).all()
    inc = db.get(Incident, run.incident_id)
    unsupported = all(h.validation_status in {"insufficient_evidence", "contradicted"} for h in hyps)
    if out is None or unsupported or (out.insufficient_evidence and all(h.validation_status != "supported" for h in hyps)):
        run.status = "inconclusive"
        run.error = run.error or "Evidence was insufficient to support a probable root cause."
        inc.status = "inconclusive"
    else:
        run.status = "completed"
        inc.status = "awaiting_review"
    run.finished_at = now()
    run.stage = "awaiting_review" if run.status == "completed" else "preparing_results"
    run.stage_log = [*run.stage_log, {"stage": run.stage, "at": now().isoformat(), "detail": run.status}]
    db.commit()
