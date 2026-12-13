"""Configured service topology for the monitored ShopIQ environment (the 'configured dependencies')."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Service, ServiceDependency


def service_defs() -> list[dict]:
    s = get_settings()
    return [
        {"id": "api-gateway", "display_name": "API Gateway", "kind": "gateway",
         "health_url": f"{s.shopiq_gateway_url}/health", "prometheus_job": "api-gateway",
         "description": "Public entry point; forwards checkout and catalogue requests to the Order Service."},
        {"id": "order-service", "display_name": "Order Service", "kind": "service",
         "health_url": f"{s.shopiq_orders_url}/health" if s.shopiq_orders_url else None, "prometheus_job": "order-service",
         "description": "Validates carts, persists orders in PostgreSQL and calls the Payment Service."},
        {"id": "payment-service", "display_name": "Payment Service", "kind": "service",
         "health_url": f"{s.shopiq_payment_url}/health" if s.shopiq_payment_url else None, "prometheus_job": "payment-service",
         "description": "Simulated card authorisation; persists payments in PostgreSQL."},
        {"id": "postgresql", "display_name": "PostgreSQL", "kind": "database", "health_url": None,
         "prometheus_job": "postgresql", "description": "ShopIQ transactional database (orders, payments, catalogue)."},
    ]


CONFIGURED_EDGES = [("api-gateway", "order-service"), ("order-service", "payment-service"),
                    ("order-service", "postgresql"), ("payment-service", "postgresql")]
SERVICE_IDS = [d["id"] for d in service_defs()]
CHECKOUT_LATENCY_LIMIT_MS = 1500


def sync_registry(db: Session) -> None:
    for d in service_defs():
        svc = db.get(Service, d["id"])
        if svc is None:
            db.add(Service(**d))
        else:
            for k, v in d.items():
                setattr(svc, k, v)
    db.flush()
    existing = {(e.source_id, e.target_id) for e in db.scalars(select(ServiceDependency))}
    for src, dst in CONFIGURED_EDGES:
        if (src, dst) not in existing:
            db.add(ServiceDependency(source_id=src, target_id=dst, protocol="sql" if dst == "postgresql" else "http"))
    db.commit()


def downstream(service: str) -> list[str]:
    return [d for s, d in CONFIGURED_EDGES if s == service]


def upstream(service: str) -> list[str]:
    return [s for s, d in CONFIGURED_EDGES if d == service]


def distance(a: str, b: str) -> int | None:
    """Undirected hop distance in the configured graph."""
    if a == b:
        return 0
    adj: dict[str, set[str]] = {}
    for s, d in CONFIGURED_EDGES:
        adj.setdefault(s, set()).add(d)
        adj.setdefault(d, set()).add(s)
    seen, frontier, hops = {a}, [a], 0
    while frontier:
        hops += 1
        nxt = []
        for n in frontier:
            for m in adj.get(n, ()):
                if m == b:
                    return hops
                if m not in seen:
                    seen.add(m)
                    nxt.append(m)
        frontier = nxt
    return None


def is_downstream_of(candidate: str, of: str) -> bool:
    """True if candidate is reachable from `of` following call direction (i.e. a dependency of it)."""
    stack, seen = [of], set()
    while stack:
        n = stack.pop()
        for d in downstream(n):
            if d == candidate:
                return True
            if d not in seen:
                seen.add(d)
                stack.append(d)
    return False
