from __future__ import annotations

import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.incidents import get_incident
from app.auth.deps import require
from app.core.audit import audit
from app.core.db import get_db
from app.core.errors import AppError
from app.models import Incident, RecoveryAction, User
from app.recovery import service
from app.recovery.verification import verify_system

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["review & recovery"])


class ReviewIn(BaseModel):
    decision: str = Field(pattern="^(confirm|correct|reject|stop)$")
    hypothesis_id: str | None = None
    corrected_component: str | None = Field(default=None, pattern="^(api-gateway|order-service|payment-service|postgresql)$")
    corrected_category: str | None = Field(default=None, pattern="^(unavailable|connection_configuration|authentication_failure|application_error|latency|resource_exhaustion|other)$")
    comment: str = Field(default="", max_length=2000)
    reinvestigate: bool = False


class DecisionIn(BaseModel):
    recommendation_hash: str = Field(min_length=64, max_length=64)
    comment: str = Field(default="", max_length=2000)


@router.post("/incidents/{incident_id}/review")
def review(incident_id: str, body: ReviewIn, user: User = Depends(require("review")), db: Session = Depends(get_db)):
    inc = get_incident(db, incident_id)
    return service.review(db, inc, user, body.decision, body.hypothesis_id, body.comment, body.corrected_component,
                          body.corrected_category, body.reinvestigate)


def _ra(db: Session, rid: str) -> RecoveryAction:
    ra = db.get(RecoveryAction, rid)
    if not ra:
        raise AppError(404, "not_found", "Recovery action not found")
    return ra


@router.get("/recovery/{recovery_id}")
def get_recovery(recovery_id: str, _: User = Depends(require("view")), db: Session = Depends(get_db)):
    return service.recovery_out(_ra(db, recovery_id))


@router.post("/recovery/{recovery_id}/approve")
def approve(recovery_id: str, body: DecisionIn, user: User = Depends(require("recovery.decide")), db: Session = Depends(get_db)):
    return service.recovery_out(service.decide_recovery(db, _ra(db, recovery_id), user, True, body.recommendation_hash, body.comment))


@router.post("/recovery/{recovery_id}/reject")
def block(recovery_id: str, body: DecisionIn, user: User = Depends(require("recovery.decide")), db: Session = Depends(get_db)):
    return service.recovery_out(service.decide_recovery(db, _ra(db, recovery_id), user, False, body.recommendation_hash, body.comment))


@router.post("/recovery/{recovery_id}/perform")
async def perform(recovery_id: str, user: User = Depends(require("recovery.decide")), db: Session = Depends(get_db)):
    """Operator performs the approved lab recovery operation. Refused unless this exact recommendation is approved."""
    from app.lab.service import perform_recovery_op
    from app.recovery.templates import recommend
    ra = _ra(db, recovery_id)
    if ra.status not in ("approved", "verification_failed") or ra.approved_hash != ra.recommendation_hash:
        audit(db, user.id, "recovery.perform_refused", "recovery_action", ra.id, {"status": ra.status})
        db.commit()
        raise AppError(403, "not_approved", f"Recovery action is '{ra.status}'; only an approved recommendation can be performed")
    op = recommend(ra.component, ra.category)["lab_op"]
    if not op:
        raise AppError(400, "host_side_operation", "This recovery is a host-side operator command: " + ra.operator_instructions)
    result = await perform_recovery_op(op)
    audit(db, user.id, "recovery.performed", "recovery_action", ra.id, {"operation": op, "success": result["success"]})
    db.commit()
    return {"operation": op, **result}


@router.post("/recovery/{recovery_id}/verify")
async def verify(recovery_id: str, user: User = Depends(require("recovery.decide")), db: Session = Depends(get_db)):
    ra = _ra(db, recovery_id)
    inc = db.get(Incident, ra.incident_id)
    if ra.status not in ("approved", "verification_failed") or inc.status not in ("recovery_approved", "recovery_unsuccessful"):
        raise AppError(409, "invalid_transition", f"Verification requires an approved recovery (action '{ra.status}', incident '{inc.status}')")
    if ra.approved_hash != ra.recommendation_hash:
        raise AppError(403, "not_approved", "Verification requires approval of this recommendation")
    previous = ra.verification or {}
    attempts = previous.get("attempts", [previous] if previous else [])
    service.transition(inc, "verification_pending")
    ra.status = "verification_pending"
    db.commit()
    started = datetime.now(timezone.utc)
    try:
        result = await verify_system(category=ra.category)
    except Exception:
        log.exception("Recovery verification checks could not finish for action %s", ra.id)
        result = {"passed": False, "checks": {"verification_checks_completed": False},
                  "test_traffic": None, "started_at": started.isoformat(),
                  "finished_at": datetime.now(timezone.utc).isoformat()}
    attempt = {**result, "verified_by": user.id}
    ra.verification = {**result, "attempts": [*attempts, attempt]}
    ra.verified_by, ra.verified_at = user.id, datetime.now(timezone.utc)
    ra.status = "verified" if result["passed"] else "verification_failed"
    service.transition(inc, "resolved" if result["passed"] else "recovery_unsuccessful")
    audit(db, user.id, "recovery.verified", "recovery_action", ra.id, {"passed": result["passed"], "checks": result["checks"]})
    if result["passed"]:
        from app.reports.service import generate_report
        db.flush()
        generate_report(db, inc)  # commits resolution, audit and report together
    else:
        db.commit()
    return {"recovery": service.recovery_out(ra), "verification": result, "incident_status": inc.status}
