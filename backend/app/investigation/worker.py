"""Single in-process worker with job state persisted in SQLite (no Redis/Celery)."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone

from sqlalchemy import select

from app.core.audit import audit
from app.core.db import SessionLocal
from app.gemini.client import GeminiError
from app.investigation.engine import Cancelled, run_investigation
from app.models import Incident, InvestigationRun

log = logging.getLogger("traceiq.worker")
POLL_SECONDS = 1.0


def reconcile_interrupted() -> int:
    """On startup, runs left 'running' were interrupted by a restart: mark them failed (never successful)."""
    with SessionLocal() as db:
        n = 0
        for run in db.scalars(select(InvestigationRun).where(InvestigationRun.status == "running")):
            run.status = "failed"
            run.error = "interrupted_by_restart: the backend restarted while this investigation was running"
            run.finished_at = datetime.now(timezone.utc)
            inc = db.get(Incident, run.incident_id)
            if inc.status in ("investigating", "queued"):
                inc.status = "failed"
            n += 1
        from app.models import EvaluationRun
        for ev in db.scalars(select(EvaluationRun).where(EvaluationRun.status.in_(("queued", "running")))):
            ev.status, ev.error = "failed", "interrupted_by_restart"
            ev.finished_at = datetime.now(timezone.utc)
        for run in db.scalars(select(InvestigationRun).where(InvestigationRun.status.like("queued_eval%"))):
            run.status, run.error = "failed", "interrupted_by_restart"
        db.commit()
        if n:
            log.warning("reconciled %s interrupted investigation(s)", n)
        return n


async def process(run_id: str, llm=None) -> None:
    with SessionLocal() as db:
        run = db.get(InvestigationRun, run_id)
        inc = db.get(Incident, run.incident_id)
        if run.cancel_requested:
            run.status, inc.status = "cancelled", "cancelled"
            run.finished_at = datetime.now(timezone.utc)
            db.commit()
            return
        if run.mode == "traceiq":
            inc.status = "investigating"
        db.commit()
        try:
            await run_investigation(db, run, llm)
        except Cancelled:
            db.rollback()
            run = db.get(InvestigationRun, run_id)
            run.status = "cancelled"
            run.error = "cancelled by user"
            run.finished_at = datetime.now(timezone.utc)
            if run.mode == "traceiq":
                db.get(Incident, run.incident_id).status = "cancelled"
            db.commit()
        except GeminiError as e:
            db.rollback()
            run = db.get(InvestigationRun, run_id)
            run.status = "inconclusive"
            run.error = f"gemini_{e.kind}: {e}"
            run.finished_at = datetime.now(timezone.utc)
            if run.mode == "traceiq":
                db.get(Incident, run.incident_id).status = "inconclusive"
            audit(db, None, "investigation.gemini_failure", "investigation", run.id, {"kind": e.kind})
            db.commit()
        except Exception as e:  # noqa: BLE001
            log.exception("investigation %s failed", run_id)
            db.rollback()
            run = db.get(InvestigationRun, run_id)
            run.status = "failed"
            run.error = f"{type(e).__name__}: {str(e)[:500]}"
            run.finished_at = datetime.now(timezone.utc)
            if run.mode == "traceiq":
                db.get(Incident, run.incident_id).status = "failed"
            db.commit()


async def worker_loop() -> None:
    log.info("investigation worker started")
    while True:
        try:
            with SessionLocal() as db:
                run = db.scalar(select(InvestigationRun).where(InvestigationRun.status == "queued")
                                .order_by(InvestigationRun.created_at).limit(1))
                run_id = run.id if run else None
            if run_id:
                await process(run_id)
            else:
                await asyncio.sleep(POLL_SECONDS)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("worker loop error")
            await asyncio.sleep(POLL_SECONDS * 5)
