"""Recovery verification with fresh evidence: health checks, DB probe, live test checkouts, current error rate."""
from __future__ import annotations

from datetime import datetime, timezone

import httpx

from app.core.registry import service_defs
from app.investigation.diagnostics import check_database_availability
from app.lab.service import generate_traffic
from app.telemetry import sources


async def verify_system(test_requests: int = 5) -> dict:
    started = datetime.now(timezone.utc)
    health = await sources.check_health(service_defs())
    db = await check_database_availability()
    traffic = await generate_traffic(test_requests, concurrency=2)
    err = None
    try:
        async with httpx.AsyncClient(timeout=5) as c:
            res = await sources.prom_query(c, 'sum(rate(shopiq_http_requests_total{status=~"5.."}[1m]))')
            err = float(res[0]["value"][1]) if res else 0.0
    except Exception as exc:  # noqa: BLE001
        err = f"unavailable ({type(exc).__name__})"
    checks = {
        "all_services_healthy": all(h["status"] == "healthy" for k, h in health.items() if h["status"] != "unknown"),
        "database_reachable": db.get("status") == "reachable",
        "test_checkouts_succeeded": traffic["succeeded"] == traffic["requested"],
    }
    return {"passed": all(checks.values()), "checks": checks, "health": health, "database": db,
            "test_traffic": traffic, "recent_5xx_rate_per_s_1m_window": err,
            "note": "The 1-minute 5xx rate can still include errors from before recovery.",
            "started_at": started.isoformat(), "finished_at": datetime.now(timezone.utc).isoformat()}
