"""Allowlisted read-only diagnostic tools. Targets are fixed component IDs resolved through the registry; the model
can only *name* a tool and a component from closed enums — it never supplies URLs, hosts, SQL or commands."""
from __future__ import annotations

import asyncio
import time
from datetime import datetime, timedelta, timezone

import httpx

from app.core.config import get_settings
from app.core.registry import SERVICE_IDS, downstream, service_defs
from app.telemetry import sources

MAX_RESULT_CHARS = 4000
TIMEOUT = 5


def _svc(target: str) -> dict:
    return next(d for d in service_defs() if d["id"] == target)


async def check_service_health(target: str) -> dict:
    res = await sources.check_health([_svc(target)])
    return res[target]


async def check_database_availability(target: str = "postgresql") -> dict:
    """SELECT 1 as the restricted traceiq_probe role (no table privileges) on the fixed DB host."""
    s = get_settings()
    if not s.shopiq_probe_password:
        return {"status": "not_configured", "detail": "SHOPIQ_PROBE_PASSWORD not set"}
    import asyncpg
    t0 = time.perf_counter()
    try:
        conn = await asyncpg.connect(host=s.shopiq_db_host, port=5432, user="traceiq_probe",
                                     password=s.shopiq_probe_password, database="shopiq", timeout=3)
        try:
            await conn.fetchval("SELECT 1")
            active = await conn.fetchval("SELECT count(*) FROM pg_stat_activity WHERE datname='shopiq'")
        finally:
            await conn.close()
        return {"status": "reachable", "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
                "active_connections": active}
    except Exception as exc:  # noqa: BLE001
        return {"status": "unreachable", "error_type": type(exc).__name__, "detail": str(exc)[:200]}


async def check_dependency_connectivity(target: str) -> dict:
    """Report the dependencies of `target` and their reachability as seen from TraceIQ and from target's health body."""
    out = {"target": target, "dependencies": {}}
    for dep in downstream(target):
        if dep == "postgresql":
            out["dependencies"][dep] = await check_database_availability()
        else:
            out["dependencies"][dep] = await check_service_health(dep)
    if target != "postgresql" and _svc(target)["health_url"]:
        out["target_health"] = await check_service_health(target)
    return out


async def recent_error_logs(target: str) -> dict:
    end = datetime.now(timezone.utc)
    recs, st = sources.read_logs(end - timedelta(minutes=5), end, services={target}, levels={"ERROR", "WARNING"}, limit=15)
    return {"source_status": st.status, "count": len(recs),
            "records": [{k: v for k, v in r.items() if k != "_ts"} for r in recs[-15:]]}


async def query_service_metrics(target: str) -> dict:
    out: dict = {}
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        for name, q in sources.METRIC_QUERIES.items():
            try:
                res = await sources.prom_query(client, q)
                vals = [{"labels": r["metric"], "value": r["value"][1]} for r in res
                        if (r["metric"].get("service") == target or (target == "postgresql" and name == "pg_up"))]
                if vals:
                    out[name] = vals
            except Exception as exc:  # noqa: BLE001
                out[name] = {"error": type(exc).__name__}
    return out


async def compare_error_latency_patterns(target: str) -> dict:
    now = datetime.now(timezone.utc)
    out = {}
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        for name in ("error_rate", "p95_latency_s"):
            q = sources.METRIC_QUERIES[name]
            try:
                recent = await sources.prom_query(client, q, now)
                earlier = await sources.prom_query(client, q, now - timedelta(minutes=10))
                pick = lambda rs: next((r["value"][1] for r in rs if r["metric"].get("service") == target), None)  # noqa: E731
                out[name] = {"now": pick(recent), "ten_minutes_ago": pick(earlier)}
            except Exception as exc:  # noqa: BLE001
                out[name] = {"error": type(exc).__name__}
    return out


TOOLS = {
    "check_service_health": (check_service_health, {"api-gateway", "order-service", "payment-service"}),
    "check_dependency_connectivity": (check_dependency_connectivity, set(SERVICE_IDS)),
    "check_database_availability": (check_database_availability, {"postgresql"}),
    "recent_error_logs": (recent_error_logs, {"api-gateway", "order-service", "payment-service"}),
    "query_service_metrics": (query_service_metrics, set(SERVICE_IDS)),
    "compare_error_latency_patterns": (compare_error_latency_patterns, {"api-gateway", "order-service", "payment-service"}),
}


async def run_tool(tool: str, target: str) -> tuple[str, dict, float]:
    """Returns (status, result, duration_ms). Unknown tools/targets are rejected, never executed."""
    if tool not in TOOLS:
        return "rejected", {"reason": f"tool '{tool}' is not in the allowlist"}, 0.0
    fn, targets = TOOLS[tool]
    if target not in targets:
        return "rejected", {"reason": f"target '{target}' not permitted for {tool}"}, 0.0
    t0 = time.perf_counter()
    try:
        res = await asyncio.wait_for(fn(target), TIMEOUT * 3)
        status = "ok"
    except asyncio.TimeoutError:
        res, status = {"error": "diagnostic timed out"}, "error"
    except Exception as exc:  # noqa: BLE001
        res, status = {"error": f"{type(exc).__name__}: {str(exc)[:200]}"}, "error"
    import json
    text = json.dumps(res, default=str)
    if len(text) > MAX_RESULT_CHARS:
        res = {"truncated": True, "preview": text[:MAX_RESULT_CHARS]}
    return status, res, round((time.perf_counter() - t0) * 1000, 1)


def finding(execution: str, result: dict) -> str:
    """Describe what the check observed, separately from whether it ran."""
    if execution != "ok":
        return "inconclusive"
    state = result.get("status")
    if state in {"unavailable", "unreachable", "degraded", "auth_failed"}:
        return "attention"
    if state in {"healthy", "reachable", "ok"}:
        return "normal"
    observed = [finding(execution, check) for check in result.get("dependencies", {}).values()]
    if "target_health" in result:
        observed.append(finding(execution, result["target_health"]))
    if "attention" in observed or (result.get("count") or 0) > 0:
        return "attention"
    if observed and all(item == "normal" for item in observed):
        return "normal"
    return "inconclusive"
