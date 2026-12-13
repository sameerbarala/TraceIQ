"""ShopIQ test-store helpers used by approved recovery, recovery verification and the benchmark. No web page or API
endpoint lets anyone start a fault: people start breaks from the Terminal with fault-lab/scripts/fault.sh.
Executes ONLY predefined scenarios against fixed ShopIQ internal endpoints using LAB_TOKEN.
Never imported by app.investigation / app.gemini."""
from __future__ import annotations

import asyncio
import json
import time
import uuid
from functools import lru_cache

import httpx

from app.core.config import get_settings

TARGET_URL = {"payment": "shopiq_payment_url", "orders": "shopiq_orders_url", "gateway": "shopiq_gateway_url"}


@lru_cache
def scenarios() -> list[dict]:
    with open(get_settings().fault_scenarios_file) as fh:
        return json.load(fh)["scenarios"]


def scenario(sid: str) -> dict | None:
    return next((s for s in scenarios() if s["id"] == sid), None)


def _url(target: str) -> str:
    base = getattr(get_settings(), TARGET_URL[target])
    if not base:
        raise RuntimeError(f"{target} URL not configured")
    return base


async def _call(target: str, path: str, body: dict | None = None) -> dict:
    s = get_settings()
    if not s.lab_token:
        raise RuntimeError("LAB_TOKEN not configured")
    async with httpx.AsyncClient(timeout=10) as c:
        if body is None and path.endswith("state"):
            r = await c.get(f"{_url(target)}{path}", headers={"x-lab-token": s.lab_token})
        else:
            r = await c.post(f"{_url(target)}{path}", headers={"x-lab-token": s.lab_token}, json=body or {})
        r.raise_for_status()
        return r.json()


async def apply_scenario(sid: str) -> dict:
    sc = scenario(sid)
    if not sc:
        raise KeyError(sid)
    if sc["mode"] != "lab_api":
        return {"executed": False, "requires_host_command": sc["host_command"],
                "message": "This scenario stops a container; an operator must run the host-side command."}
    results = []
    for act in sc["actions"]:
        try:
            results.append({"target": act["target"], "ok": True, "response": await _call(act["target"], "/internal/lab/apply", act["apply"])})
        except Exception as exc:  # noqa: BLE001
            results.append({"target": act["target"], "ok": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"})
    return {"executed": True, "success": all(r["ok"] for r in results), "results": results}


async def lab_state() -> dict:
    out = {}
    for t in TARGET_URL:
        try:
            out[t] = {"reachable": True, "faults": await _call(t, "/internal/lab/state")}
        except Exception as exc:  # noqa: BLE001
            out[t] = {"reachable": False, "error": type(exc).__name__}
    return out


async def reset_all() -> dict:
    out = {}
    for t in TARGET_URL:
        try:
            out[t] = {"ok": True, "response": await _call(t, "/internal/lab/reset")}
        except Exception as exc:  # noqa: BLE001
            out[t] = {"ok": False, "error": type(exc).__name__}
    return out


# Recovery operations an operator may perform ONLY for an approved recovery action
RECOVERY_OPS = {
    "clear_db_latency": [("payment", {"db_sleep_ms": 0}), ("orders", {"db_sleep_ms": 0})],
    "release_connections": [("payment", "reset")],
    "clear_app_errors:payment": [("payment", {"error_rate": 0})],
    "clear_app_errors:orders": [("orders", {"error_rate": 0})],
    "clear_latency:payment": [("payment", {"latency_ms": 0})],
    "clear_latency:orders": [("orders", {"latency_ms": 0})],
    "restore_db_config:payment": [("payment", {"db_host_override": "", "db_bad_password": False})],
}


async def perform_recovery_op(op: str) -> dict:
    steps = RECOVERY_OPS[op]
    results = []
    for target, body in steps:
        try:
            resp = await _call(target, "/internal/lab/reset") if body == "reset" else await _call(target, "/internal/lab/apply", body)
            results.append({"target": target, "ok": True, "response": resp})
        except Exception as exc:  # noqa: BLE001
            results.append({"target": target, "ok": False, "error": type(exc).__name__})
    return {"success": all(r["ok"] for r in results), "results": results}


async def generate_traffic(count: int, concurrency: int = 3, card: str = "4242424242424242") -> dict:
    """Real checkout requests through the ShopIQ gateway with synthetic test data."""
    s = get_settings()
    sem = asyncio.Semaphore(concurrency)
    results: list[dict] = []

    async def one(i: int, client: httpx.AsyncClient):
        async with sem:
            t0 = time.perf_counter()
            body = {"customer_name": "Load Test", "customer_email": "loadtest@shopiq.test", "card_number": card,
                    "items": [{"product_id": (i % 8) + 1, "quantity": 1}]}
            try:
                r = await client.post(f"{s.shopiq_gateway_url}/api/checkout", json=body,
                                      headers={"idempotency-key": f"traffic-{uuid.uuid4().hex}"})
                st = r.json().get("status") if r.headers.get("content-type", "").startswith("application/json") else None
                results.append({"http": r.status_code, "status": st, "ms": round((time.perf_counter() - t0) * 1000),
                                "request_id": r.headers.get("x-request-id")})
            except httpx.HTTPError as exc:
                results.append({"http": None, "status": "transport_error", "error": type(exc).__name__,
                                "ms": round((time.perf_counter() - t0) * 1000)})
    async with httpx.AsyncClient(timeout=20) as client:
        await asyncio.gather(*(one(i, client) for i in range(count)))
    ok = sum(1 for r in results if r["status"] == "paid")
    return {"requested": count, "succeeded": ok, "failed": count - ok,
            "p50_ms": sorted(r["ms"] for r in results)[len(results) // 2] if results else None, "samples": results[:20]}
