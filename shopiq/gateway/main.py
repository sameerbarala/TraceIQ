"""ShopIQ API Gateway — single public entry point; forwards to Order Service."""
from __future__ import annotations

import os
import uuid

import httpx
from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse

from shopiq_common import CHECKOUTS, DOWNSTREAM_ERRORS, SERVICE, FaultState, install_middleware, request_id_var, setup_logging, setup_tracing
from shopiq_lab import install_lab

log = setup_logging()
faults = FaultState()
app = FastAPI(title="ShopIQ API Gateway")
setup_tracing(app)
install_middleware(app, log)
install_lab(app, faults)
ORDERS_URL = os.environ.get("ORDERS_URL", "http://shopiq-orders:8000")
http = httpx.AsyncClient(timeout=float(os.environ.get("ORDERS_TIMEOUT_SECONDS", "10")))


async def forward(method: str, path: str, **kw) -> JSONResponse:
    headers = {"x-request-id": request_id_var.get(), **kw.pop("headers", {})}
    try:
        r = await http.request(method, f"{ORDERS_URL}{path}", headers=headers, **kw)
        if r.status_code >= 500:
            DOWNSTREAM_ERRORS.labels(SERVICE, "orders", f"http_{r.status_code}").inc()
            log.error(f"upstream order service error {r.status_code} on {path}",
                      extra={"event": "upstream_error", "target": "orders", "status_code": r.status_code})
        return JSONResponse(r.json(), status_code=r.status_code)
    except httpx.TimeoutException:
        DOWNSTREAM_ERRORS.labels(SERVICE, "orders", "timeout").inc()
        log.error(f"order service timed out on {path}", extra={"event": "upstream_timeout", "target": "orders"})
        return JSONResponse({"detail": "order service timed out"}, status_code=504)
    except httpx.TransportError as exc:
        DOWNSTREAM_ERRORS.labels(SERVICE, "orders", "connect_error").inc()
        log.error(f"order service unreachable: {type(exc).__name__}", extra={"event": "upstream_unreachable",
                                                                            "target": "orders", "error_type": type(exc).__name__})
        return JSONResponse({"detail": "order service unavailable"}, status_code=503)


@app.get("/health")
async def health():
    return {"status": "ok", "service": SERVICE}


@app.get("/api/products")
async def products():
    return await forward("GET", "/products")


@app.get("/api/orders")
async def orders(email: str):
    return await forward("GET", "/orders", params={"email": email})


@app.post("/api/checkout")
async def checkout(request: Request, idempotency_key: str | None = Header(default=None)):
    body = await request.json()
    resp = await forward("POST", "/orders", json=body, headers={"idempotency-key": idempotency_key or str(uuid.uuid4())})
    CHECKOUTS.labels(SERVICE, "success" if resp.status_code < 400 else "failure").inc()
    if resp.status_code >= 400:
        log.error(f"checkout failed with status {resp.status_code}", extra={"event": "checkout_failed",
                                                                            "status_code": resp.status_code})
    return resp
