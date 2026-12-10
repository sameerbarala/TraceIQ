"""ShopIQ Payment Service — simulated card authorization persisted to PostgreSQL. No real payments."""
from __future__ import annotations

import asyncio
import random
import uuid

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from shopiq_common import CHECKOUTS, SERVICE, FaultState, install_middleware, setup_logging, setup_tracing
from shopiq_db import Database, DatabaseError
from shopiq_lab import install_lab

log = setup_logging()
faults = FaultState()
db = Database(faults)
app = FastAPI(title="ShopIQ Payment Service")
setup_tracing(app)
install_middleware(app, log)


class PaymentIn(BaseModel):
    order_id: uuid.UUID
    amount_cents: int = Field(gt=0, le=10_000_000)
    card_number: str = Field(min_length=12, max_length=19, pattern=r"^[0-9]+$")
    idempotency_key: str = Field(min_length=8, max_length=80)


@app.on_event("startup")
async def startup() -> None:
    await db.connect()
    log.info("payment service started", extra={"event": "service_started"})


@app.get("/health")
async def health():
    try:
        await db.run("health", lambda c: c.fetchval("SELECT 1"))
        return {"status": "ok", "service": SERVICE, "database": "ok"}
    except DatabaseError as e:
        return JSONResponse({"status": "degraded", "service": SERVICE, "database": e.kind}, status_code=503)


@app.post("/payments")
async def create_payment(body: PaymentIn):
    if faults.latency_ms:
        await asyncio.sleep(faults.latency_ms / 1000)
    if faults.error_rate and random.random() < faults.error_rate:
        log.error("payment processor internal error: NullPointer in fraud-score module",
                  extra={"event": "payment_internal_error", "error_type": "InternalProcessingError",
                         "order_id": str(body.order_id)})
        raise HTTPException(status_code=500, detail="payment processing error")
    # simulated authorization: test card 4000000000000002 is declined, everything else authorized
    status = "declined" if body.card_number == "4000000000000002" else "authorized"

    async def tx(conn):
        existing = await conn.fetchrow("SELECT id, status FROM payments WHERE idempotency_key=$1", body.idempotency_key)
        if existing:
            return existing["id"], existing["status"], True
        pid = uuid.uuid4()
        await conn.execute(
            "INSERT INTO payments (id, order_id, idempotency_key, amount_cents, card_last4, status) "
            "VALUES ($1,$2,$3,$4,$5,$6)", pid, body.order_id, body.idempotency_key, body.amount_cents,
            body.card_number[-4:], status)
        return pid, status, False

    try:
        pid, st, replay = await db.run("insert_payment", tx)
    except DatabaseError as e:
        CHECKOUTS.labels(SERVICE, "db_error").inc()
        raise HTTPException(status_code=503, detail=f"payment database unavailable ({e.kind})")
    log.info(f"payment {st}", extra={"event": "payment_processed", "order_id": str(body.order_id)})
    return {"payment_id": str(pid), "status": st, "idempotent_replay": replay}


install_lab(app, faults, db)
