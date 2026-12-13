"""Dashboard, services, dependencies, telemetry explorer and settings status. All numbers come from live sources
(Prometheus, Jaeger, log files, health checks) or the TraceIQ database; missing sources are reported as such."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from math import isfinite

import httpx
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, not_, select
from sqlalchemy.orm import Session

from app.auth.deps import require
from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import AppError
from app.gemini.client import probe_model
from app.core.registry import CONFIGURED_EDGES, SERVICE_IDS, service_defs
from app.gemini.pricing import price_for
from app.models import BENCHMARK_MARK, EvaluationRun, Hypothesis, HypothesisEvidence, Incident, InvestigationRun, ServiceDependency, User
from app.telemetry import sources

router = APIRouter(prefix="/api", tags=["dashboard & telemetry"])
ACTIVE = ("created", "queued", "investigating", "awaiting_review", "diagnosis_confirmed", "diagnosis_corrected",
          "diagnosis_rejected", "recovery_approval_pending", "recovery_approved", "recovery_blocked",
          "verification_pending", "recovery_unsuccessful")


def _window(minutes: int, start: datetime | None, end: datetime | None) -> tuple[datetime, datetime]:
    end = end or datetime.now(timezone.utc)
    return (start or end - timedelta(minutes=minutes)), end


CHECKOUT_GRAPH_SECONDS = 600
CHECKOUT_BUCKET_SECONDS = 5


def _failed_requests(records: list[dict]) -> set[str]:
    return {r["service"] for r in records if r.get("event") == "http_request"
            and isinstance(r.get("status_code"), int) and r["status_code"] >= 500}


async def _instant() -> tuple[dict, str | None]:
    """Current per-service values for the core metrics. Returns ({metric: {service: value}}, error)."""
    out: dict[str, dict[str, float]] = {}
    try:
        async with httpx.AsyncClient(timeout=5) as c:
            for name in ("request_rate", "error_rate", "p50_latency_s", "p95_latency_s", "up", "pg_up"):
                res = await sources.prom_query(c, sources.METRIC_QUERIES[name])
                for r in res:
                    svc = "postgresql" if name == "pg_up" else (r["metric"].get("service") or r["metric"].get("component"))
                    try:
                        v = float(r["value"][1])
                    except ValueError:
                        continue
                    if isfinite(v):
                        out.setdefault(name, {})[svc] = v
        return out, None
    except Exception as exc:  # noqa: BLE001
        return out, f"Prometheus unavailable: {type(exc).__name__}"


async def service_status() -> list[dict]:
    health = await sources.check_health(service_defs())
    inst, err = await _instant()
    checked_at = datetime.now(timezone.utc)
    recent, log_status = sources.read_logs(checked_at - timedelta(seconds=sources.METRIC_WINDOW_SECONDS), checked_at)
    recent_failures = _failed_requests(recent)
    out = []
    for d in service_defs():
        sid = d["id"]
        h = health[sid]
        up = inst.get("up", {}).get(sid) if sid != "postgresql" else inst.get("pg_up", {}).get(sid)
        if h["status"] == "unknown":  # PostgreSQL: use exporter's pg_up
            status = "healthy" if up == 1 else "unavailable" if up == 0 else "unknown"
        else:
            status = h["status"]
            # any failed request in the last 25 seconds marks the service degraded (no 5% allowance)
            if status == "healthy" and (sid in recent_failures
                                        or (log_status.status in {"error", "unavailable"}
                                            and (inst.get("error_rate", {}).get(sid) or 0) > 0)):
                status = "degraded"
        out.append({"id": sid, "name": d["display_name"], "kind": d["kind"], "status": status, "health": h,
                    "scrape_up": up, "recent_operation_error": sid in recent_failures, "request_rate": inst.get("request_rate", {}).get(sid),
                    "error_rate": inst.get("error_rate", {}).get(sid), "p50_latency_s": inst.get("p50_latency_s", {}).get(sid),
                    "p95_latency_s": inst.get("p95_latency_s", {}).get(sid), "metrics_error": err})
    return out


@router.get("/services")
def services(_: User = Depends(require("view"))):
    return service_defs()


@router.get("/services/health")
async def services_health(_: User = Depends(require("view"))):
    return {"checked_at": datetime.now(timezone.utc), "services": await service_status()}


@router.get("/dependencies")
async def dependencies(minutes: int = Query(60, ge=5, le=1440), _: User = Depends(require("view")), db: Session = Depends(get_db)):
    configured = [{"source": e.source_id, "target": e.target_id, "protocol": e.protocol} for e in db.scalars(select(ServiceDependency))]
    observed, err = [], None
    try:
        raw = await sources.jaeger_dependencies(datetime.now(timezone.utc), minutes * 60_000)
        observed = [{"source": d["parent"], "target": d["child"], "calls": d.get("callCount", 0)} for d in raw]
    except Exception as exc:  # noqa: BLE001
        err = f"Jaeger unavailable: {type(exc).__name__}"
    # Jaeger only sees instrumented services; DB calls appear as client spans inside the service, not as an edge.
    obs_pairs = {(o["source"], o["target"]) for o in observed}
    for c in configured:
        c["observed_in_traces"] = (c["source"], c["target"]) in obs_pairs if c["target"] != "postgresql" else None
    return {"configured": configured, "observed": observed, "observed_error": err,
            "note": "Database edges are configured; trace-observed DB calls appear as client spans within each service."}


def _latest_diagnosis(db: Session, own) -> dict | None:
    """The newest finished investigation that produced a diagnosis, with how much evidence backs its first answer."""
    row = db.execute(select(InvestigationRun, Incident, Hypothesis).join(Incident, Incident.id == InvestigationRun.incident_id)
                     .join(Hypothesis, (Hypothesis.run_id == InvestigationRun.id) & (Hypothesis.rank == 1))
                     .where(own, InvestigationRun.mode == "traceiq", InvestigationRun.status == "completed")
                     .order_by(InvestigationRun.created_at.desc()).limit(1)).first()
    if not row:
        return None
    r, i, h = row
    cited = db.scalar(select(func.count()).select_from(HypothesisEvidence).where(
        HypothesisEvidence.hypothesis_id == h.id, HypothesisEvidence.valid.is_(True), HypothesisEvidence.relation == "supporting"))
    return {"incident_id": i.id, "number": i.number, "title": i.title, "incident_status": i.status, "affected_service": i.affected_service,
            "component": h.component, "category": h.category, "description": h.description, "validation": h.validation_status,
            "evidence_cited": cited, "model": r.model, "duration_seconds": r.duration_seconds,
            "estimated_cost_usd": r.estimated_cost_usd, "created_at": r.created_at}


def _latest_benchmark(db: Session) -> dict | None:
    ev = db.scalar(select(EvaluationRun).where(EvaluationRun.status == "completed").order_by(EvaluationRun.created_at.desc()).limit(1))
    sides = {a: (ev.summary or {}).get(a, {}) for a in ("traceiq", "baseline")} if ev else {}
    if not ev or not all(s.get("evaluated") for s in sides.values()):
        return None
    return {"id": ev.id, "model": ev.model, "finished_at": ev.finished_at,
            **{a: {"correct": round(s["top1_accuracy"] * s["evaluated"]), "evaluated": s["evaluated"]} for a, s in sides.items()}}


@router.get("/dashboard")
async def dashboard(minutes: int = Query(60, ge=5, le=1440), start: datetime | None = None, end: datetime | None = None,
                    service: str | None = Query(None, pattern="^(api-gateway|order-service|payment-service|postgresql)$"),
                    _: User = Depends(require("view")), db: Session = Depends(get_db)):
    ws, we = _window(minutes, start, end)
    svcs = await service_status()
    counts = {s: 0 for s in ("healthy", "degraded", "unavailable", "unknown")}
    for s in svcs:
        counts[s["status"]] = counts.get(s["status"], 0) + 1
    # The evaluation runner opens its own incidents; they belong to the Evaluation page, not to the on-call picture.
    own = not_(Incident.observations.startswith(BENCHMARK_MARK, autoescape=True))
    inc_counts = dict(db.execute(select(Incident.status, func.count()).where(own).group_by(Incident.status)).all())
    recent = db.scalars(select(Incident).where(own).order_by(Incident.created_at.desc()).limit(6)).all()
    runs = db.scalars(select(InvestigationRun).join(Incident, Incident.id == InvestigationRun.incident_id).where(own, InvestigationRun.mode == "traceiq").order_by(InvestigationRun.created_at.desc()).limit(6)).all()
    top = {h.run_id: h for h in db.scalars(select(Hypothesis).where(Hypothesis.rank == 1, Hypothesis.run_id.in_([r.id for r in runs])))}
    # time series for charts
    series: dict = {}
    series_err = None
    step = max(int((we - ws).total_seconds() / 120), 15)
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            for name in ("request_rate", "error_rate", "p95_latency_s"):
                res = await sources.prom_range(c, sources.METRIC_QUERIES[name], ws, we, step)
                series[name] = [{"service": r["metric"].get("service"),
                                 "points": [[float(t), float(v)] for t, v in r["values"] if v not in ("NaN", "+Inf", "-Inf")]}
                                for r in res if not service or r["metric"].get("service") == service]
    except Exception as exc:  # noqa: BLE001
        series_err = f"Prometheus unavailable: {type(exc).__name__}"
    _, log_status = sources.read_logs(we - timedelta(minutes=5), we, limit=1)
    _, trace_status = await sources.search_traces(we - timedelta(minutes=5), we, limit=1)
    return {
        "window": {"start": ws, "end": we},
        "components": {"total": len(svcs), **counts}, "services": svcs,
        "incidents": {"active": sum(v for k, v in inc_counts.items() if k in ACTIVE), "resolved": inc_counts.get("resolved", 0),
                      "inconclusive": inc_counts.get("inconclusive", 0), "failed": inc_counts.get("failed", 0),
                      "by_status": inc_counts},
        "latest_diagnosis": _latest_diagnosis(db, own), "benchmark": _latest_benchmark(db),
        "recent_incidents": [{"id": i.id, "number": i.number, "title": i.title, "severity": i.severity, "status": i.status,
                              "affected_service": i.affected_service, "created_at": i.created_at} for i in recent],
        "recent_investigations": [{"id": r.id, "incident_id": r.incident_id, "status": r.status, "stage": r.stage,
                                   "created_at": r.created_at, "duration_seconds": r.duration_seconds,
                                   "top_hypothesis": {"component": top[r.id].component, "category": top[r.id].category,
                                                      "validation": top[r.id].validation_status} if r.id in top else None}
                                  for r in runs],
        "series": series, "series_error": series_err,
        "freshness": {"logs": {"status": log_status.status, "latest": log_status.latest},
                      "traces": {"status": trace_status.status, "detail": trace_status.detail},
                      "metrics": {"status": ("unavailable" if series_err else
                                             "ok" if any(row["points"] for rows in series.values() for row in rows)
                                             else "empty")}},
        "edges": [{"source": a, "target": b} for a, b in CONFIGURED_EDGES],
    }


@router.get("/telemetry/logs")
def logs(minutes: int = Query(30, ge=1, le=1440), start: datetime | None = None, end: datetime | None = None,
         service: str | None = None, level: str | None = Query(None, pattern="^(INFO|WARNING|ERROR)(,(INFO|WARNING|ERROR))*$"),
         q: str | None = Query(None, max_length=200), trace_id: str | None = Query(None, max_length=64),
         request_id: str | None = Query(None, max_length=64), page: int = Query(1, ge=1), page_size: int = Query(100, ge=1, le=500),
         _: User = Depends(require("view"))):
    from app.telemetry.redaction import redact
    ws, we = _window(minutes, start, end)
    svcs = set(service.split(",")) & set(SERVICE_IDS) if service else None
    recs, st = sources.read_logs(ws, we, svcs, set(level.split(",")) if level else None, q, trace_id, request_id, limit=5000)
    recs = list(reversed(recs))
    items = [redact({k: v for k, v in r.items() if k != "_ts"}) for r in recs[(page - 1) * page_size: page * page_size]]
    return {"items": items, "total": len(recs), "page": page, "page_size": page_size, "source": st.dict()}


def summarize_checkouts(recs: list[dict], limit: int) -> list[dict]:
    """One row per checkout request, newest first, joined by trace ID from log records in time order.

    A declined card is a normal HTTP 200 for the services, so the result comes from the checkout's own log events."""
    by_trace: dict[str, list[dict]] = {}
    for r in recs:
        if r.get("trace_id"):
            by_trace.setdefault(r["trace_id"], []).append(r)
    rows = []
    for tid, group in by_trace.items():
        req = next((r for r in group if r.get("service") == "api-gateway" and r.get("event") == "http_request"
                    and r.get("path") == "/api/checkout"), None)
        if req is None:
            continue
        events = {r.get("message") for r in group if r.get("event") == "payment_processed"}
        code = int(req.get("status_code") or 0)
        errors = [r for r in group if r.get("level") == "ERROR"]
        if code >= 500:
            result = "failed"
        elif code >= 400:
            result = "rejected"
        elif "payment declined" in events:
            result = "declined"
        elif "payment authorized" in events:
            result = "paid"
        else:
            result = "unknown"
        # The earliest error is the one closest to where the request went wrong.
        reason = "card declined" if result == "declined" else (errors[0].get("message") if errors and result != "paid" else None)
        rows.append({"trace_id": tid, "at": req["timestamp"], "result": result, "reason": reason,
                     "service": errors[0].get("service") if errors and result == "failed" else None,
                     "status_code": code, "duration_ms": req.get("duration_ms")})
    rows.sort(key=lambda r: r["at"], reverse=True)
    return rows[:limit]


def checkout_traffic(records: list[dict], source: sources.SourceStatus, end: datetime) -> dict:
    """Count completed gateway POSTs from one telemetry source and one clock."""
    totals: dict[int, list[int]] = {}
    current_total = current_failed = 0
    recent_start = end - timedelta(seconds=sources.METRIC_WINDOW_SECONDS)
    for row in records:
        code = row.get("status_code")
        if not (row.get("event") == "http_request" and row.get("method") == "POST"
                and row.get("path") == "/api/checkout" and isinstance(code, int)):
            continue
        at = row["_ts"]
        bucket = int(at.timestamp()) // CHECKOUT_BUCKET_SECONDS * CHECKOUT_BUCKET_SECONDS
        failed = int(code >= 500)
        counts = totals.setdefault(bucket, [0, 0])
        counts[0] += 1
        counts[1] += failed
        if at >= recent_start:
            current_total += 1
            current_failed += failed
    points = []
    if totals:
        last_completed = int(end.timestamp()) // CHECKOUT_BUCKET_SECONDS * CHECKOUT_BUCKET_SECONDS
        for bucket in range(min(totals), last_completed, CHECKOUT_BUCKET_SECONDS):
            total, failed = totals.get(bucket, (0, 0))
            points.append({"t": bucket + CHECKOUT_BUCKET_SECONDS,
                           "total": total / CHECKOUT_BUCKET_SECONDS, "failed": failed / CHECKOUT_BUCKET_SECONDS})
    if source.status in {"unavailable", "error"}:
        status = "missing"
    elif source.status != "ok":
        status = "stale" if source.latest else "missing"
    elif not current_total:
        status = "no_traffic"
    else:
        status = "failures" if current_failed else "zero_failures"
    return {"status": status, "window_seconds": sources.METRIC_WINDOW_SECONDS, "chart_minutes": CHECKOUT_GRAPH_SECONDS // 60,
            "current_total": current_total, "current_failed": current_failed, "points": points, "source": source.dict()}


@router.get("/telemetry/checkout-traffic")
def live_checkout_traffic(_: User = Depends(require("view"))):
    end = datetime.now(timezone.utc)
    rows, status = sources.read_logs(end - timedelta(seconds=CHECKOUT_GRAPH_SECONDS), end,
                                     services={"api-gateway"}, limit=20_000)
    return checkout_traffic(rows, status, end)


@router.get("/telemetry/checkouts")
def checkouts(minutes: int = Query(60, ge=1, le=1440), limit: int = Query(8, ge=1, le=100), _: User = Depends(require("view"))):
    from app.telemetry.redaction import redact
    ws, we = _window(minutes, None, None)
    recs, st = sources.read_logs(ws, we, limit=20000)
    return {"items": [{**r, "reason": redact({"m": r["reason"]})["m"]} for r in summarize_checkouts(recs, limit)], "source": st.dict()}


@router.get("/telemetry/metrics")
async def metrics(minutes: int = Query(30, ge=5, le=1440), start: datetime | None = None, end: datetime | None = None,
                  metric: str = Query("request_rate"), _: User = Depends(require("view"))):
    if metric not in sources.METRIC_QUERIES:
        raise AppError(400, "unknown_metric", f"metric must be one of {sorted(sources.METRIC_QUERIES)}")
    ws, we = _window(minutes, start, end)
    step = max(int((we - ws).total_seconds() / 150), 5)
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            res = await sources.prom_range(c, sources.METRIC_QUERIES[metric], ws, we, step)
    except Exception as exc:  # noqa: BLE001
        return {"metric": metric, "series": [], "error": f"Prometheus unavailable: {type(exc).__name__}"}
    return {"metric": metric, "query": sources.METRIC_QUERIES[metric], "step": step, "error": None,
            "series": [{"labels": r["metric"], "points": [[float(t), float(v)] for t, v in r["values"] if v not in ("NaN", "+Inf", "-Inf")]}
                       for r in res], "available_metrics": sorted(sources.METRIC_QUERIES)}


@router.get("/telemetry/traces")
async def traces(minutes: int = Query(30, ge=1, le=1440), start: datetime | None = None, end: datetime | None = None,
                 service: str = Query("api-gateway", pattern="^(api-gateway|order-service|payment-service)$"),
                 errors_only: bool = False, min_duration_ms: int | None = Query(None, ge=1, le=60000),
                 limit: int = Query(40, ge=1, le=200), _: User = Depends(require("view"))):
    ws, we = _window(minutes, start, end)
    items, st = await sources.search_traces(ws, we, service, errors_only, limit, min_duration_ms)
    return {"items": [{k: v for k, v in t.items() if k != "spans"} for t in items], "source": st.dict()}


@router.get("/telemetry/traces/{trace_id}")
async def trace(trace_id: str, _: User = Depends(require("view"))):
    if not trace_id.isalnum() or len(trace_id) > 64:
        raise AppError(400, "invalid_trace_id", "Invalid trace ID")
    try:
        t = await sources.get_trace(trace_id)
    except Exception as exc:  # noqa: BLE001
        raise AppError(503, "jaeger_unavailable", f"Jaeger unavailable: {type(exc).__name__}") from exc
    if not t:
        raise AppError(404, "not_found", "Trace not found (it may have expired from Jaeger's in-memory store)")
    return t


@router.get("/settings/status")
async def settings_status(user: User = Depends(require("view"))):
    s = get_settings()
    gemini = {"configured": bool(s.gemini_api_key), "model": s.gemini_model, "reachable": None, "detail": None}
    if s.gemini_api_key and user.role == "admin":
        ok, detail = await probe_model()
        gemini.update(reachable=ok, detail=detail)
    conn = {}
    async with httpx.AsyncClient(timeout=3) as c:
        for name, url in (("prometheus", f"{s.prometheus_url}/-/ready"), ("jaeger", f"{s.jaeger_url}/api/services"),
                          ("shopiq_gateway", f"{s.shopiq_gateway_url}/health")):
            try:
                r = await c.get(url)
                conn[name] = "ok" if r.status_code < 400 else f"http {r.status_code}"
            except Exception as exc:  # noqa: BLE001
                conn[name] = f"unreachable ({type(exc).__name__})"
    import os
    conn["shopiq_logs"] = "mounted" if os.path.isdir(s.shopiq_log_dir) else "not mounted"
    return {"gemini": gemini, "connectivity": conn,
            "limits": {"max_rounds": s.investigation_max_rounds, "token_budget": s.investigation_token_budget,
                       "max_evidence": s.investigation_max_evidence, "gemini_timeout_s": s.gemini_timeout_seconds,
                       "gemini_max_retries": s.gemini_max_retries},
            "pricing": dict(zip(("input_per_mtok", "output_per_mtok"), price_for(s.gemini_model) or (None, None))),
            "session_ttl_minutes": s.session_ttl_minutes, "cookie_secure": s.cookie_secure}
