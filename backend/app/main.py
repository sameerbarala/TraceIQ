"""TraceIQ API entry point."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import ROUTERS
from app.core.bootstrap import bootstrap
from app.core.config import get_settings
from app.core.db import SessionLocal
from app.core.errors import install_error_handlers
from app.core.registry import sync_registry
from app.gemini.pricing import backfill_costs

logging.basicConfig(level=logging.INFO, format='{"ts":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":"%(message)s"}')
log = logging.getLogger("traceiq")


def run_migrations(url: str | None = None) -> None:
    cfg = Config(str(Path(__file__).resolve().parent.parent / "alembic.ini"))
    if url:
        cfg.attributes["url"] = url
    command.upgrade(cfg, "head")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    run_migrations()
    with SessionLocal() as db:
        sync_registry(db)
        backfill_costs(db)
        for line in bootstrap(db):
            log.info("bootstrap: %s", line)
    worker_task = None
    if settings.run_worker:
        from app.investigation.worker import reconcile_interrupted, worker_loop
        reconcile_interrupted()
        worker_task = asyncio.create_task(worker_loop())
    yield
    if worker_task:
        worker_task.cancel()


def create_app() -> FastAPI:
    settings = get_settings()
    if not settings.secret_key:
        log.warning("SECRET_KEY is empty; set it in .env")
    app = FastAPI(title="TraceIQ API", version="0.1.0", lifespan=lifespan,
                  description="AI-assisted incident investigation for cloud-native systems. "
                              "Unsafe methods require the X-CSRF-Token header returned by /api/auth/me.")
    app.add_middleware(CORSMiddleware, allow_origins=settings.cors_list, allow_credentials=True,
                       allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["content-type", "x-csrf-token"])
    install_error_handlers(app)
    for r in ROUTERS:
        app.include_router(r)

    @app.get("/api/healthz", tags=["system"])
    def healthz():
        return {"status": "ok"}

    return app


app = create_app()
