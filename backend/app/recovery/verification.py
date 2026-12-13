"""Fresh, read-only probes and synthetic checkouts used to verify an approved recovery."""
from __future__ import annotations

from datetime import datetime, timezone

import httpx

from app.core.registry import CHECKOUT_LATENCY_LIMIT_MS, service_defs
from app.investigation.diagnostics import check_database_availability
from app.lab.service import generate_traffic
from app.telemetry import sources


async def verify_system(test_requests: int = 5, category: str | None = None) -> dict:
    started = datetime.now(timezone.utc)
    services = [service for service in service_defs() if service["kind"] != "database"]
    health = await sources.check_health(services)
    db = await check_database_availability()
    traffic = await generate_traffic(test_requests, concurrency=2)
    error_rate = None
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            query = f'sum(rate(shopiq_http_requests_total{{status=~"5.."}}[{sources.METRIC_WINDOW_SECONDS}s]))'
            result = await sources.prom_query(client, query)
            if result:
                error_rate = float(result[0]["value"][1])
    except (httpx.HTTPError, ValueError, RuntimeError):
        pass
    checks = {
        "all_services_healthy": all(health.get(service["id"], {}).get("status") == "healthy" for service in services),
        "database_reachable": db.get("status") == "reachable",
        "test_checkouts_succeeded": traffic["requested"] == test_requests > 0 and traffic["succeeded"] == test_requests,
    }
    latency = None
    if category == "latency":
        durations = [s["ms"] for s in traffic.get("samples", []) if s.get("status") == "paid"
                     and isinstance(s.get("ms"), (int, float))]
        latency = {"limit_ms": CHECKOUT_LATENCY_LIMIT_MS, "max_ms": max(durations, default=None),
                   "measured_paid_checkouts": len(durations)}
        checks["fresh_checkout_latency_within_limit"] = (
            len(durations) == test_requests > 0 and latency["max_ms"] <= CHECKOUT_LATENCY_LIMIT_MS
        )
    return {"passed": all(checks.values()), "checks": checks, "health": health, "database": db,
            "test_traffic": traffic, "checkout_latency": latency, "recent_5xx_rate_per_s_1m_window": error_rate,
            "note": f"The rolling {sources.METRIC_WINDOW_SECONDS}-second 5xx rate may include pre-recovery errors.",
            "started_at": started.isoformat(), "finished_at": datetime.now(timezone.utc).isoformat()}
