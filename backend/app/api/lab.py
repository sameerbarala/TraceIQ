from __future__ import annotations

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.deps import require
from app.core.audit import audit
from app.core.db import get_db
from app.core.errors import AppError
from app.lab import service as lab
from app.models import AuditLog, User

router = APIRouter(prefix="/api/lab", tags=["fault lab (admin)"])


class InjectIn(BaseModel):
    scenario_id: str = Field(pattern="^F(0[1-9]|10)$")


class TrafficIn(BaseModel):
    count: int = Field(default=10, ge=1, le=100)
    concurrency: int = Field(default=3, ge=1, le=10)
    decline_card: bool = False


@router.get("/scenarios")
def list_scenarios(_: User = Depends(require("lab"))):
    return lab.scenarios()


@router.get("/status")
async def status(_: User = Depends(require("lab")), db: Session = Depends(get_db)):
    history = db.scalars(select(AuditLog).where(AuditLog.action.startswith("lab.")).order_by(AuditLog.id.desc()).limit(50)).all()
    return {"services": await lab.lab_state(),
            "history": [{"id": h.id, "action": h.action, "target": h.target_id, "details": h.details,
                         "created_at": h.created_at} for h in history]}


@router.post("/inject")
async def inject(body: InjectIn, user: User = Depends(require("lab")), db: Session = Depends(get_db)):
    if not lab.scenario(body.scenario_id):
        raise AppError(404, "not_found", "Unknown scenario")
    res = await lab.apply_scenario(body.scenario_id)
    audit(db, user.id, "lab.inject", "scenario", body.scenario_id, {"executed": res.get("executed"), "success": res.get("success")})
    db.commit()
    return res


@router.post("/reset")
async def reset(user: User = Depends(require("lab")), db: Session = Depends(get_db)):
    """Emergency / maintenance reset of every app-level fault. Recorded as an administrative intervention,
    NOT as incident recovery. Stopped containers still need ./fault-lab/scripts/fault.sh reset."""
    res = await lab.reset_all()
    audit(db, user.id, "lab.emergency_reset", "lab", None, {"results": {k: v["ok"] for k, v in res.items()}})
    db.commit()
    return {"results": res, "note": "Administrative intervention; host-stopped containers require the host reset script."}


@router.post("/traffic")
async def traffic(body: TrafficIn, user: User = Depends(require("lab")), db: Session = Depends(get_db)):
    res = await lab.generate_traffic(body.count, body.concurrency, "4000000000000002" if body.decline_card else "4242424242424242")
    audit(db, user.id, "lab.traffic", "lab", None, {k: res[k] for k in ("requested", "succeeded", "failed")})
    db.commit()
    return res
