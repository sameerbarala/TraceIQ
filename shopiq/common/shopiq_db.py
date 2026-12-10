"""asyncpg pool wrapper with test-only fault hooks (bad host/credentials, slow queries, pool exhaustion).
All faults cause *real* driver behaviour (DNS failure, auth failure, pg_sleep, acquire timeout)."""
from __future__ import annotations

import asyncio
import logging
import os
import time

import asyncpg
from opentelemetry import trace

from shopiq_common import DB_ERRORS, DB_LATENCY, SERVICE, FaultState

tracer = trace.get_tracer("shopiq.db")
log = logging.getLogger("shopiq")


class Database:
    def __init__(self, faults: FaultState) -> None:
        self.faults = faults
        self.pool: asyncpg.Pool | None = None
        self._held: list[asyncpg.Connection] = []
        self.pool_size = int(os.environ.get("DB_POOL_SIZE", "5"))
        self.acquire_timeout = float(os.environ.get("DB_ACQUIRE_TIMEOUT", "3"))

    def _dsn_parts(self) -> dict:
        return dict(
            host=self.faults.db_host_override or os.environ.get("DB_HOST", "shopiq-postgres"),
            port=int(os.environ.get("DB_PORT", "5432")),
            user=os.environ.get("DB_USER", "shopiq"),
            password=self.faults.db_password_override or os.environ["DB_PASSWORD"],
            database=os.environ.get("DB_NAME", "shopiq"),
        )

    async def connect(self) -> None:
        await self.close()
        try:
            self.pool = await asyncpg.create_pool(**self._dsn_parts(), min_size=0, max_size=self.pool_size,
                                                  timeout=3, command_timeout=15)
        except Exception as exc:  # pool creation is lazy with min_size=0, but be safe
            log.error("db pool creation failed", extra={"event": "db_pool_error", "error": str(exc)[:300],
                                                         "error_type": type(exc).__name__})
            self.pool = None

    async def close(self) -> None:
        await self.release_held()
        if self.pool is not None:
            try:
                await asyncio.wait_for(self.pool.close(), 5)
            except Exception:
                self.pool.terminate()
            self.pool = None

    async def run(self, op: str, fn):
        """Acquire a connection and run fn(conn) inside a span; record metrics/logs for failures."""
        if self.pool is None:
            await self.connect()
        start = time.perf_counter()
        with tracer.start_as_current_span(f"db.{op}", attributes={"db.system": "postgresql", "db.operation": op,
                                                                  "peer.service": "postgres"}) as span:
            try:
                if self.pool is None:
                    raise ConnectionError("database pool unavailable")
                async with self.pool.acquire(timeout=self.acquire_timeout) as conn:
                    if self.faults.db_sleep_ms:
                        await conn.execute("SELECT pg_sleep($1)", self.faults.db_sleep_ms / 1000)
                    return await fn(conn)
            except Exception as exc:
                kind = classify_db_error(exc)
                DB_ERRORS.labels(SERVICE, kind).inc()
                span.record_exception(exc)
                span.set_status(trace.Status(trace.StatusCode.ERROR, kind))
                log.error(f"database operation {op} failed: {type(exc).__name__}: {str(exc)[:200]}",
                          extra={"event": "db_error", "error": str(exc)[:500], "error_type": kind, "target": "postgres"})
                raise DatabaseError(kind, str(exc)) from exc
            finally:
                DB_LATENCY.labels(SERVICE, op).observe(time.perf_counter() - start)

    async def hold(self, n: int) -> int:
        """F10: hold n pooled connections open so other requests time out acquiring."""
        if self.pool is None:
            await self.connect()
        held = 0
        for _ in range(n):
            try:
                self._held.append(await self.pool.acquire(timeout=3))
                held += 1
            except Exception:
                break
        return held

    async def release_held(self) -> None:
        while self._held:
            conn = self._held.pop()
            try:
                await self.pool.release(conn)
            except Exception:
                pass


class DatabaseError(Exception):
    def __init__(self, kind: str, message: str) -> None:
        super().__init__(message)
        self.kind = kind


def classify_db_error(exc: Exception) -> str:
    name = type(exc).__name__
    text = str(exc).lower()
    if isinstance(exc, asyncpg.InvalidPasswordError) or "password authentication failed" in text:
        return "auth_failed"
    if isinstance(exc, asyncio.TimeoutError) or "timeout" in name.lower():
        return "timeout"
    if "name or service not known" in text or "nodename nor servname" in text or "gaierror" in name.lower() \
            or "temporary failure in name resolution" in text:
        return "dns_resolution_failed"
    if isinstance(exc, (ConnectionRefusedError, OSError, ConnectionError)) or "connection" in text:
        return "connection_failed"
    if isinstance(exc, asyncpg.PostgresError):
        return "query_error"
    return name
