from __future__ import annotations

import asyncio
import random

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import require
from app.core.audit import audit
from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import AppError
from app.models import EvaluationResult, EvaluationRun, User

router = APIRouter(prefix="/api/evaluation", tags=["evaluation"])
ALL = ["H00", "F02", "F03", "F05", "F07", "F08", "F09", "F10", "F01", "F04", "F06"]
_tasks: set = set()


class RunIn(BaseModel):
    scenario_ids: list[str] = Field(default_factory=lambda: list(ALL), min_length=1, max_length=11)
    seed: int | None = None
    include_host_scenarios: bool = False


class AckIn(BaseModel):
    scenario_id: str = Field(pattern="^F0[146]$")
    action: str = Field(pattern="^(inject|reset)$")
    success: bool


@router.post("/run", status_code=202)
async def run(body: RunIn, user: User = Depends(require("evaluation.run")), db: Session = Depends(get_db)):
    bad = [s for s in body.scenario_ids if s not in ALL]
    if bad:
        raise AppError(422, "unknown_scenario", f"Unknown scenarios {bad}")
    if not get_settings().gemini_api_key:
        raise AppError(409, "gemini_not_configured", "GEMINI_API_KEY is not configured; benchmarks need the real model")
    if db.scalar(select(EvaluationRun).where(EvaluationRun.status.in_(("queued", "running")))):
        raise AppError(409, "evaluation_active", "A benchmark is already running")
    ev = EvaluationRun(model=get_settings().gemini_model, scenario_ids=body.scenario_ids,
                       order_seed=body.seed if body.seed is not None else random.randint(1, 10**6), created_by=user.id,
                       notes=("Host scenarios F01/F04/F06 included: each pauses for an operator acknowledgement." if body.include_host_scenarios
                              else "Host-side container scenarios (F01, F04, F06) skipped; run scripts/evaluate.py to include them."))
    db.add(ev)
    audit(db, user.id, "evaluation.started", "evaluation", ev.id, {"scenarios": body.scenario_ids})
    db.commit()
    from app.evaluation.runner import run_evaluation
    t = asyncio.create_task(run_evaluation(ev.id, include_host=body.include_host_scenarios))
    _tasks.add(t)
    t.add_done_callback(_tasks.discard)
    return {"id": ev.id, "status": ev.status, "order_seed": ev.order_seed}


@router.get("/results")
def results(_: User = Depends(require("view")), db: Session = Depends(get_db)):
    runs = db.scalars(select(EvaluationRun).order_by(EvaluationRun.created_at.desc()).limit(50)).all()
    return {"runs": [{c.name: getattr(r, c.name) for c in EvaluationRun.__table__.columns} for r in runs],
            "evaluated": any(r.status == "completed" for r in runs)}


@router.get("/runs/{eval_id}")
def run_detail(eval_id: str, _: User = Depends(require("view")), db: Session = Depends(get_db)):
    ev = db.get(EvaluationRun, eval_id)
    if not ev:
        raise AppError(404, "not_found", "Evaluation run not found")
    rs = db.scalars(select(EvaluationResult).where(EvaluationResult.evaluation_run_id == eval_id)
                    .order_by(EvaluationResult.scenario_id, EvaluationResult.approach)).all()
    from app.evaluation.runner import export_doc
    return export_doc(ev, rs)


@router.get("/runs/{eval_id}/export")
def export(eval_id: str, u: User = Depends(require("view")), db: Session = Depends(get_db)):
    import json
    doc = run_detail(eval_id, u, db)
    return Response(json.dumps(doc, indent=2, default=str), media_type="application/json",
                    headers={"content-disposition": f'attachment; filename="traceiq-evaluation-{eval_id[:8]}.json"'})


@router.post("/runs/{eval_id}/host-ack")
def host_ack(eval_id: str, body: AckIn, user: User = Depends(require("evaluation.run")), db: Session = Depends(get_db)):
    ev = db.get(EvaluationRun, eval_id)
    if not ev or ev.status != "running":
        raise AppError(409, "not_running", "Evaluation is not running")
    waiting = (ev.progress or {}).get("awaiting_host")
    if not waiting or waiting["scenario_id"] != body.scenario_id or waiting["action"] != body.action:
        raise AppError(409, "unexpected_ack", "The benchmark is not waiting for this host action", {"awaiting": waiting})
    ev.progress = {**ev.progress, "host_ack": body.model_dump()}
    audit(db, user.id, "evaluation.host_ack", "evaluation", ev.id, body.model_dump())
    db.commit()
    return {"acknowledged": True}
