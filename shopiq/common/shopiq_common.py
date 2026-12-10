"""Shared observability + lab helpers for ShopIQ services (logging, tracing, metrics, fault state)."""
from __future__ import annotations

import json
import logging
import os
import time
import uuid
from contextvars import ContextVar
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler

from fastapi import FastAPI, Header, HTTPException, Request
from opentelemetry import trace
from opentelemetry.exporter.otlp.proto.grpc.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from starlette.responses import Response

SERVICE = os.environ.get("SERVICE_NAME", "unknown")
request_id_var: ContextVar[str] = ContextVar("request_id", default="")

HTTP_REQUESTS = Counter("shopiq_http_requests_total", "HTTP requests", ["service", "method", "route", "status"])
HTTP_LATENCY = Histogram(
    "shopiq_http_request_duration_seconds", "HTTP request latency", ["service", "method", "route"],
    buckets=(0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10),
)
DOWNSTREAM_ERRORS = Counter("shopiq_downstream_errors_total", "Errors calling dependencies", ["service", "target", "kind"])
DB_ERRORS = Counter("shopiq_db_errors_total", "Database errors", ["service", "kind"])
DB_LATENCY = Histogram("shopiq_db_query_duration_seconds", "DB op latency", ["service", "op"],
                       buckets=(0.005, 0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10))
CHECKOUTS = Counter("shopiq_checkouts_total", "Checkout outcomes", ["service", "outcome"])


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        span = trace.get_current_span().get_span_context()
        doc = {
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
            "service": SERVICE,
            "level": record.levelname,
            "event": getattr(record, "event", record.getMessage()),
            "message": record.getMessage(),
            "request_id": request_id_var.get() or None,
            "trace_id": format(span.trace_id, "032x") if span.trace_id else None,
            "span_id": format(span.span_id, "016x") if span.span_id else None,
        }
        for k in ("status_code", "duration_ms", "error", "error_type", "path", "method", "target", "order_id"):
            v = getattr(record, k, None)
            if v is not None:
                doc[k] = v
        return json.dumps(doc)


def setup_logging() -> logging.Logger:
    log = logging.getLogger("shopiq")
    log.setLevel(logging.INFO)
    log.handlers.clear()
    fmt = JsonFormatter()
    sh = logging.StreamHandler()
    sh.setFormatter(fmt)
    log.addHandler(sh)
    log_dir = os.environ.get("LOG_DIR", "/var/log/shopiq")
    try:
        os.makedirs(log_dir, exist_ok=True)
        fh = RotatingFileHandler(os.path.join(log_dir, f"{SERVICE}.log"), maxBytes=5_000_000, backupCount=3)
        fh.setFormatter(fmt)
        log.addHandler(fh)
    except OSError:
        log.warning("file logging unavailable", extra={"event": "log_file_unavailable"})
    return log


def setup_tracing(app: FastAPI) -> None:
    provider = TracerProvider(resource=Resource.create({"service.name": SERVICE}))
    endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT")
    if endpoint:
        provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=endpoint, insecure=True)))
    trace.set_tracer_provider(provider)
    FastAPIInstrumentor.instrument_app(app, excluded_urls="metrics,health,internal/lab")
    HTTPXClientInstrumentor().instrument()


def install_middleware(app: FastAPI, log: logging.Logger) -> None:
    @app.middleware("http")
    async def observe(request: Request, call_next):
        rid = request.headers.get("x-request-id") or str(uuid.uuid4())
        request_id_var.set(rid)
        route = request.url.path
        if route.startswith("/orders/") or route.startswith("/api/orders/"):
            route = route.rsplit("/", 1)[0] + "/{id}"
        start = time.perf_counter()
        status = 500
        try:
            response = await call_next(request)
            status = response.status_code
            response.headers["x-request-id"] = rid
            return response
        except Exception as exc:  # unhandled -> logged and re-raised
            log.error("unhandled exception", extra={"event": "unhandled_exception", "error": str(exc)[:500],
                                                     "error_type": type(exc).__name__})
            raise
        finally:
            dur = time.perf_counter() - start
            if route not in ("/metrics", "/health") and not route.startswith("/internal"):
                HTTP_REQUESTS.labels(SERVICE, request.method, route, str(status)).inc()
                HTTP_LATENCY.labels(SERVICE, request.method, route).observe(dur)
                level = logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO
                log.log(level, f"{request.method} {request.url.path} -> {status}",
                        extra={"event": "http_request", "status_code": status, "duration_ms": round(dur * 1000, 1),
                               "path": request.url.path, "method": request.method})

    @app.get("/metrics", include_in_schema=False)
    def metrics() -> Response:
        return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)


class FaultState:
    """In-memory, test-only fault switches. Changed only through token-guarded /internal/lab endpoints."""

    def __init__(self) -> None:
        self.latency_ms = 0
        self.error_rate = 0.0  # 0..1 fraction of requests that raise an internal error
        self.db_sleep_ms = 0
        self.db_host_override: str | None = None
        self.db_password_override: str | None = None
        self.hold_connections = 0

    def as_dict(self) -> dict:
        return {"latency_ms": self.latency_ms, "error_rate": self.error_rate, "db_sleep_ms": self.db_sleep_ms,
                "db_host_overridden": self.db_host_override is not None,
                "db_password_overridden": self.db_password_override is not None,
                "hold_connections": self.hold_connections}


def require_lab_token(x_lab_token: str | None = Header(default=None)) -> None:
    expected = os.environ.get("LAB_TOKEN")
    if not expected or x_lab_token != expected:
        raise HTTPException(status_code=403, detail="lab token required")
