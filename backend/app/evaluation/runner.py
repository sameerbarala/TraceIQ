"""Benchmark runner: inject scenario → generate real traffic → freeze one telemetry snapshot → run TraceIQ and the
single-prompt baseline on that same snapshot with the same model → score against hidden ground truth → reset."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
from datetime import datetime, timedelta, timezone
from typing import Awaitable, Callable

from sqlalchemy import select

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.evaluation.scoring import score_run
from app.investigation import worker
from app.investigation.engine import collect_snapshot
from app.lab import service as lab
from app.models import (BENCHMARK_MARK, DiagnosticCheck, Evidence, EvaluationResult, EvaluationRun, Hypothesis, HypothesisEvidence,
                        Incident, InvestigationRun)

log = logging.getLogger("traceiq.eval")
WARMUP_REQUESTS = 10
FAULT_REQUESTS = 15
SETTLE_SECONDS = 20
# Isolation between scenarios. Prometheus rates look back 1 minute, so after a reset we wait QUIET_SECONDS before the
# healthy baseline starts; the incident window then opens LOOKBACK_SECONDS before injection. Nothing the models see
# (logs, traces, metrics or the metric baseline) can therefore contain the previous scenario's fault.
QUIET_SECONDS = 80
BASELINE_SECONDS = 60
LOOKBACK_SECONDS = 30
# Ground-truth-free incident text shared by every scenario (the evaluator never describes the fault).
INCIDENT_TEXT = ("Checkout requests are failing or slow",
                 "Customers report that checkout is failing or taking too long. Investigate the cause.")



class QuotaExhausted(RuntimeError):
    """Daily Gemini quota is gone: stop, because every later run would be scored as a wrong diagnosis."""


HostHook = Callable[[str, str], Awaitable[bool]]  # (scenario_id, "inject"|"reset") -> success


async def _process(run_id: str, llm=None) -> None:
    await worker.process(run_id, llm)


def _update(eval_id: str, **progress) -> None:
    with SessionLocal() as db:
        ev = db.get(EvaluationRun, eval_id)
        ev.progress = {**ev.progress, **progress}
        db.commit()


async def run_scenario(eval_id: str, sid: str, approaches_order: list[str], user_id: str | None,
                       host_hook: HostHook | None, llm=None) -> None:
    sc = lab.scenario(sid) if sid != "H00" else {"id": "H00", "mode": "none"}
    if sc["mode"] == "host_script" and host_hook is None:
        with SessionLocal() as db:
            for a in approaches_order:
                db.add(EvaluationResult(evaluation_run_id=eval_id, scenario_id=sid, approach=a, status="skipped",
                                        error="requires host-side container stop; run scripts/evaluate.py on the host"))
            db.commit()
        return
    await lab.reset_all()
    await asyncio.sleep(QUIET_SECONDS)
    baseline_start = datetime.now(timezone.utc)
    await lab.generate_traffic(WARMUP_REQUESTS)
    window_start = baseline_start + timedelta(seconds=BASELINE_SECONDS)
    inject_at = window_start + timedelta(seconds=LOOKBACK_SECONDS)
    await asyncio.sleep(max(0, (inject_at - datetime.now(timezone.utc)).total_seconds()))
    injected = True
    if sc["mode"] == "lab_api":
        injected = (await lab.apply_scenario(sid)).get("success", False)
    elif sc["mode"] == "host_script":
        injected = await host_hook(sid, "inject")
    try:
        await lab.generate_traffic(FAULT_REQUESTS, concurrency=3)
        await asyncio.sleep(SETTLE_SECONDS)
        with SessionLocal() as db:
            num = (db.scalar(select(Incident.number).order_by(Incident.number.desc()).limit(1)) or 0) + 1
            inc = Incident(number=num, title=INCIDENT_TEXT[0], description=INCIDENT_TEXT[1], affected_service="api-gateway",
                           severity="sev2", window_start=window_start, window_end=datetime.now(timezone.utc),
                           observations=f"{BENCHMARK_MARK}{eval_id[:8]}]", created_by=user_id or _system_user(db), status="created")
            db.add(inc)
            db.commit()
            snap = await collect_snapshot(db, inc, baseline=window_start - baseline_start)
            run_ids = {}
            for a in approaches_order:
                r = InvestigationRun(incident_id=inc.id, mode=a, status="queued_eval", snapshot_id=snap.id, created_by=user_id)
                db.add(r)
                db.flush()
                run_ids[a] = r.id
            db.commit()
        for a in approaches_order:
            with SessionLocal() as db:
                db.get(InvestigationRun, run_ids[a]).status = "queued_eval_running"
                db.commit()
            await _process(run_ids[a], llm)
            _record(eval_id, sid, a, run_ids[a], injected)
            with SessionLocal() as db:
                err = db.get(InvestigationRun, run_ids[a]).error or ""
            if err.startswith("gemini_quota_exhausted"):
                raise QuotaExhausted(f"stopped at {sid}/{a}; accuracy from this run is not valid. {err}")
    finally:
        if sc["mode"] == "lab_api":
            await lab.reset_all()
        elif sc["mode"] == "host_script":
            await host_hook(sid, "reset")
            await asyncio.sleep(10)


HOST_COMMANDS = {"inject": "./fault-lab/scripts/fault.sh {sid}", "reset": "./fault-lab/scripts/fault.sh reset"}


def operator_hook(eval_id: str, timeout_s: int = 600) -> HostHook:
    """Pause the benchmark until an operator (or scripts/evaluate.py on the host) runs the host command and
    acknowledges it via POST /api/evaluation/runs/{id}/host-ack. TraceIQ itself never touches Docker."""
    async def hook(sid: str, action: str) -> bool:
        cmd = HOST_COMMANDS[action].format(sid=sid)
        _update(eval_id, awaiting_host={"scenario_id": sid, "action": action, "command": cmd}, host_ack=None)
        for _ in range(timeout_s // 2):
            await asyncio.sleep(2)
            with SessionLocal() as db:
                prog = db.get(EvaluationRun, eval_id).progress
            ack = prog.get("host_ack")
            if ack and ack.get("scenario_id") == sid and ack.get("action") == action:
                _update(eval_id, awaiting_host=None)
                if action == "inject":
                    await asyncio.sleep(5)
                return bool(ack.get("success"))
        _update(eval_id, awaiting_host=None)
        return False
    return hook


def _system_user(db) -> str:
    from app.models import User
    return db.scalar(select(User.id).where(User.role == "admin").limit(1))


def _record(eval_id: str, sid: str, approach: str, run_id: str, injected: bool) -> None:
    with SessionLocal() as db:
        run = db.get(InvestigationRun, run_id)
        hyps = db.scalars(select(Hypothesis).where(Hypothesis.run_id == run_id)).all()
        links = [{"cited_code": l.cited_code, "relation": l.relation, "valid": l.valid, "evidence_id": l.evidence_id}
                 for h in hyps for l in db.scalars(select(HypothesisEvidence).where(HypothesisEvidence.hypothesis_id == h.id))]
        ev = {e.id: {"service": e.service, "polarity": e.content.get("_polarity")}
              for e in db.scalars(select(Evidence).where(Evidence.run_id == run_id))}
        sc = score_run(sid, [{"rank": h.rank, "component": h.component, "category": h.category} for h in hyps], links, ev) \
            if hyps else {"top1_correct": False, "top3_correct": False, "evidence_refs_total": 0, "evidence_refs_valid": 0,
                          "evidence_relevant": 0}
        n_diag = len(db.scalars(select(DiagnosticCheck).where(DiagnosticCheck.run_id == run_id)).all())
        db.add(EvaluationResult(
            evaluation_run_id=eval_id, scenario_id=sid, approach=approach, investigation_run_id=run_id,
            status=run.status if run.status in ("completed", "inconclusive") else "failed",
            predicted=[{"rank": h.rank, "component": h.component, "category": h.category, "validation": h.validation_status}
                       for h in sorted(hyps, key=lambda h: h.rank)],
            duration_seconds=run.duration_seconds, diagnostic_checks=n_diag, api_calls=run.api_calls,
            input_tokens=run.input_tokens, output_tokens=run.output_tokens, estimated_cost_usd=run.estimated_cost_usd,
            error=(run.error or "") + ("" if injected else " | fault injection reported failure"), **sc))
        db.commit()


def summarize(results: list[EvaluationResult]) -> dict:
    out = {}
    for a in ("traceiq", "baseline"):
        rs = [r for r in results if r.approach == a and r.status != "skipped"]
        n = len(rs)
        if not n:
            out[a] = {"evaluated": 0}
            continue
        refs = sum(r.evidence_refs_total for r in rs)
        valid = sum(r.evidence_refs_valid for r in rs)
        durs = [r.duration_seconds for r in rs if r.duration_seconds is not None]
        costs = [r.estimated_cost_usd for r in rs if r.estimated_cost_usd is not None]
        out[a] = {
            "evaluated": n, "top1_accuracy": sum(bool(r.top1_correct) for r in rs) / n,
            "top3_accuracy": sum(bool(r.top3_correct) for r in rs) / n,
            "mean_duration_s": sum(durs) / len(durs) if durs else None,
            "evidence_reference_validity": valid / refs if refs else None,
            "evidence_relevance": sum(r.evidence_relevant for r in rs) / valid if valid else None,
            "mean_diagnostic_checks": sum(r.diagnostic_checks for r in rs) / n,
            "total_api_calls": sum(r.api_calls for r in rs), "total_input_tokens": sum(r.input_tokens for r in rs),
            "total_output_tokens": sum(r.output_tokens for r in rs),
            "total_estimated_cost_usd": sum(costs) if len(costs) == n else None,
            "inconclusive_rate": sum(r.status == "inconclusive" for r in rs) / n,
            "failed_rate": sum(r.status == "failed" for r in rs) / n,
        }
    out["skipped"] = sorted({r.scenario_id for r in results if r.status == "skipped"})
    return out


async def run_evaluation(eval_id: str, host_hook: HostHook | None = None, llm=None, include_host: bool = False) -> None:
    if include_host and host_hook is None:
        host_hook = operator_hook(eval_id)
    with SessionLocal() as db:
        ev = db.get(EvaluationRun, eval_id)
        ev.status = "running"
        scenario_ids, seed, user_id = list(ev.scenario_ids), ev.order_seed, ev.created_by
        db.commit()
    rng = random.Random(seed)
    order = scenario_ids[:]
    rng.shuffle(order)
    _update(eval_id, order=order, done=[], current=None)
    try:
        for i, sid in enumerate(order):
            approaches = ["traceiq", "baseline"] if i % 2 == 0 else ["baseline", "traceiq"]  # alternate to reduce order bias
            _update(eval_id, current=sid, approaches_order=approaches)
            await run_scenario(eval_id, sid, approaches, user_id, host_hook, llm)
            with SessionLocal() as db:
                done = db.get(EvaluationRun, eval_id).progress.get("done", [])
            _update(eval_id, done=[*done, sid], current=None)
        status, err = "completed", None
    except Exception as exc:  # noqa: BLE001
        log.exception("evaluation failed")
        status, err = "failed", f"{type(exc).__name__}: {str(exc)[:300]}"
    with SessionLocal() as db:
        ev = db.get(EvaluationRun, eval_id)
        results = db.scalars(select(EvaluationResult).where(EvaluationResult.evaluation_run_id == eval_id)).all()
        ev.summary = summarize(results)
        ev.status, ev.error, ev.finished_at = status, err, datetime.now(timezone.utc)
        db.commit()
        _export(ev, results)


def _export(ev: EvaluationRun, results: list[EvaluationResult]) -> None:
    d = get_settings().evaluation_results_dir
    try:
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, f"evaluation-{ev.created_at:%Y%m%dT%H%M%S}-{ev.id[:8]}.json"), "w") as fh:
            json.dump(export_doc(ev, results), fh, indent=2, default=str)
    except OSError as exc:
        log.warning("could not export evaluation results: %s", exc)


def export_doc(ev: EvaluationRun, results: list[EvaluationResult]) -> dict:
    cols = [c.name for c in EvaluationResult.__table__.columns]
    return {"evaluation_run": {c.name: getattr(ev, c.name) for c in EvaluationRun.__table__.columns},
            "results": [{c: getattr(r, c) for c in cols} for r in results],
            "methodology": "docs/evaluation-methodology.md"}
