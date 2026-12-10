"""ShopIQ Order Service — validates cart, persists order in PostgreSQL, calls Payment Service."""
from __future__ import annotations

import asyncio
import logging
import os
import random
import uuid

import httpx
from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

EMAIL = r"^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$"

from shopiq_common import CHECKOUTS, DOWNSTREAM_ERRORS, SERVICE, FaultState, install_middleware, request_id_var, setup_logging, setup_tracing
from shopiq_db import Database, DatabaseError
from shopiq_lab import install_lab

log = setup_logging()
faults = FaultState()
db = Database(faults)
app = FastAPI(title="ShopIQ Order Service")
setup_tracing(app)
install_middleware(app, log)
install_lab(app, faults, db)
PAYMENT_URL = os.environ.get("PAYMENT_URL", "http://shopiq-payment:8000")
PAYMENT_TIMEOUT = float(os.environ.get("PAYMENT_TIMEOUT_SECONDS", "5"))
http = httpx.AsyncClient(timeout=PAYMENT_TIMEOUT)


class Item(BaseModel):
    product_id: int = Field(gt=0)
    quantity: int = Field(ge=1, le=20)


class OrderIn(BaseModel):
    customer_email: str = Field(pattern=EMAIL, max_length=254)
    customer_name: str = Field(min_length=1, max_length=80)
    items: list[Item] = Field(min_length=1, max_length=20)
    card_number: str = Field(min_length=12, max_length=19, pattern=r"^[0-9]+$")


@app.get("/health")
async def health():
    try:
        await db.run("health", lambda c: c.fetchval("SELECT 1"))
        return {"status": "ok", "service": SERVICE, "database": "ok"}
    except DatabaseError as e:
        return JSONResponse({"status": "degraded", "service": SERVICE, "database": e.kind}, status_code=503)


@app.get("/products")
async def products():
    try:
        rows = await db.run("list_products", lambda c: c.fetch(
            "SELECT id, sku, name, description, category, price_cents, image FROM products ORDER BY id"))
    except DatabaseError as e:
        raise HTTPException(503, f"catalogue unavailable ({e.kind})")
    return [dict(r) for r in rows]


@app.get("/orders")
async def list_orders(email: str = Query(pattern=EMAIL, max_length=254)):
    async def q(c):
        return await c.fetch(
            "SELECT o.id, o.status, o.total_cents, o.failure_reason, o.created_at FROM orders o "
            "JOIN customers cu ON cu.id=o.customer_id WHERE cu.email=$1 ORDER BY o.created_at DESC LIMIT 50", email)
    try:
        rows = await db.run("list_orders", q)
    except DatabaseError as e:
        raise HTTPException(503, f"order history unavailable ({e.kind})")
    return [{**dict(r), "id": str(r["id"]), "created_at": r["created_at"].isoformat()} for r in rows]


@app.post("/orders")
async def create_order(body: OrderIn, idempotency_key: str = Header(min_length=8, max_length=80)):
    if faults.latency_ms:
        await asyncio.sleep(faults.latency_ms / 1000)
    if faults.error_rate and random.random() < faults.error_rate:
        log.error("order validation pipeline crashed", extra={"event": "order_internal_error"})
        raise HTTPException(500, "order processing error")

    async def create(conn):
        existing = await conn.fetchrow("SELECT id, status, total_cents FROM orders WHERE idempotency_key=$1", idempotency_key)
        if existing:
            return existing, True
        async with conn.transaction():
            cust = await conn.fetchval(
                "INSERT INTO customers (email, name) VALUES ($1,$2) ON CONFLICT (email) DO UPDATE SET name=EXCLUDED.name "
                "RETURNING id", body.customer_email, body.customer_name)
            ids = [i.product_id for i in body.items]
            prices = {r["id"]: r["price_cents"] for r in await conn.fetch(
                "SELECT id, price_cents FROM products WHERE id = ANY($1::int[])", ids)}
            missing = [i for i in ids if i not in prices]
            if missing:
                raise HTTPException(422, f"unknown products {missing}")
            total = sum(prices[i.product_id] * i.quantity for i in body.items)
            oid = uuid.uuid4()
            await conn.execute("INSERT INTO orders (id, idempotency_key, customer_id, status, total_cents) "
                               "VALUES ($1,$2,$3,'pending',$4)", oid, idempotency_key, cust, total)
            await conn.executemany("INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents) "
                                   "VALUES ($1,$2,$3,$4)",
                                   [(oid, i.product_id, i.quantity, prices[i.product_id]) for i in body.items])
            return {"id": oid, "status": "pending", "total_cents": total}, False

    try:
        order, replay = await db.run("create_order", create)
    except DatabaseError as e:
        CHECKOUTS.labels(SERVICE, "db_error").inc()
        raise HTTPException(503, f"order database unavailable ({e.kind})")
    oid = order["id"]
    if replay and order["status"] != "pending":
        return {"order_id": str(oid), "status": order["status"], "total_cents": order["total_cents"], "idempotent_replay": True}

    # call payment service
    status, reason = "paid", None
    try:
        r = await http.post(f"{PAYMENT_URL}/payments", headers={"x-request-id": request_id_var.get()}, json={
            "order_id": str(oid), "amount_cents": order["total_cents"], "card_number": body.card_number,
            "idempotency_key": f"pay-{idempotency_key}"})
        if r.status_code >= 500:
            DOWNSTREAM_ERRORS.labels(SERVICE, "payment", f"http_{r.status_code}").inc()
            status, reason = "failed", f"payment service returned {r.status_code}: {r.json().get('detail', '')[:120]}"
        elif r.status_code >= 400:
            status, reason = "failed", f"payment rejected request ({r.status_code})"
        elif r.json()["status"] == "declined":
            status, reason = "payment_failed", "card declined"
    except httpx.TimeoutException:
        DOWNSTREAM_ERRORS.labels(SERVICE, "payment", "timeout").inc()
        status, reason = "failed", f"payment service timed out after {PAYMENT_TIMEOUT}s"
    except httpx.TransportError as exc:
        DOWNSTREAM_ERRORS.labels(SERVICE, "payment", "connect_error").inc()
        status, reason = "failed", f"payment service unreachable: {type(exc).__name__}"
    if reason:
        log.error(f"checkout failed for order {oid}: {reason}", extra={"event": "checkout_failed", "order_id": str(oid),
                                                                       "target": "payment", "error": reason})
    try:
        await db.run("update_order", lambda c: c.execute(
            "UPDATE orders SET status=$2, failure_reason=$3, updated_at=now() WHERE id=$1", oid, status, reason))
    except DatabaseError:
        log.error("could not record final order status; order left pending", extra={"event": "order_status_unrecorded",
                                                                                     "order_id": str(oid)})
    CHECKOUTS.labels(SERVICE, status).inc()
    if status == "failed":
        return JSONResponse({"order_id": str(oid), "status": status, "detail": reason}, status_code=502)
    return {"order_id": str(oid), "status": status, "total_cents": order["total_cents"], "detail": reason}


@app.on_event("startup")
async def startup() -> None:
    await db.connect()
    log.info("order service started", extra={"event": "service_started"})
