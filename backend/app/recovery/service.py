"""Human review and recovery state machine. Enforced server-side; every decision is attributed and audited."""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.audit import audit
from app.core.errors import AppError
from app.models import Hypothesis, HypothesisEvidence, Incident, InvestigationRun, RecoveryAction, Review, User
from app.recovery.templates import recommend

TRANSITIONS: dict[str, set[str]] = {
    "created": {"queued"},
    "queued": {"investigating", "cancelled", "failed"},
    "investigating": {"awaiting_review", "inconclusive", "failed", "cancelled"},
    "awaiting_review": {"diagnosis_confirmed", "diagnosis_corrected", "diagnosis_rejected", "cancelled", "queued"},
    "inconclusive": {"queued", "diagnosis_corrected", "cancelled"},
    "failed": {"queued"},
    "cancelled": {"queued"},
    "diagnosis_confirmed": {"recovery_approval_pending"},
    "diagnosis_corrected": {"recovery_approval_pending", "queued"},
    "diagnosis_rejected": {"queued", "cancelled"},
    "recovery_approval_pending": {"recovery_approved", "recovery_blocked", "recovery_approval_pending"},
    "recovery_approved": {"verification_pending"},
    "recovery_blocked": {"recovery_approval_pending", "queued"},
    "verification_pending": {"resolved", "recovery_unsuccessful"},
    "recovery_unsuccessful": {"verification_pending", "queued"},
    "resolved": set(),
}


def transition(inc: Incident, to: str) -> None:
    if to not in TRANSITIONS.get(inc.status, set()):
        raise AppError(409, "invalid_transition", f"Incident cannot move from '{inc.status}' to '{to}'")
    inc.status = to
    if to == "resolved":
        inc.resolved_at = datetime.now(timezone.utc)


def latest_run(db: Session, inc: Incident) -> InvestigationRun | None:
    return db.scalar(select(InvestigationRun).where(InvestigationRun.incident_id == inc.id, InvestigationRun.mode == "traceiq")
                     .order_by(InvestigationRun.created_at.desc()))


def _rec_hash(run_id: str, version: int, component: str, category: str, action: str) -> str:
    return hashlib.sha256(f"{run_id}|{version}|{component}|{category}|{action}".encode()).hexdigest()


def create_recommendation(db: Session, inc: Incident, run: InvestigationRun, review: Review, component: str,
                          category: str, hyp: Hypothesis | None) -> RecoveryAction:
    # any earlier undecided/approved recommendation is invalidated
    for old in db.scalars(select(RecoveryAction).where(RecoveryAction.incident_id == inc.id,
                                                       RecoveryAction.status.in_(("pending", "approved")))):
        old.status = "superseded"
    version = len(db.scalars(select(RecoveryAction).where(RecoveryAction.incident_id == inc.id)).all()) + 1
    t = recommend(component, category)
    support = []
    if hyp:
        support = [link.cited_code for link in db.scalars(select(HypothesisEvidence).where(
            HypothesisEvidence.hypothesis_id == hyp.id, HypothesisEvidence.relation == "supporting",
            HypothesisEvidence.valid.is_(True)))]
    ra = RecoveryAction(incident_id=inc.id, run_id=run.id, review_id=review.id, version=version, component=component,
                        category=category,
                        action=t["action"], reason=f"Diagnosis ({review.decision}): {component} / {category}. "
                                                   + (hyp.description if hyp and review.decision == "confirm" else review.comment or ""),
                        expected_outcome=t["expected"], risks=t["risks"], operator_instructions=t["operator"],
                        supporting_evidence=support, status="pending",
                        recommendation_hash=_rec_hash(run.id, version, component, category, t["action"]))
    ra.reason = ra.reason[:2000]
    db.add(ra)
    db.flush()
    return ra


def review(db: Session, inc: Incident, user: User, decision: str, hypothesis_id: str | None, comment: str,
           corrected_component: str | None, corrected_category: str | None, reinvestigate: bool) -> dict:
    run = latest_run(db, inc)
    if run is None or run.status in ("queued", "running"):
        raise AppError(409, "no_reviewable_run", "There is no finished investigation to review")
    hyp = None
    if hypothesis_id:
        hyp = db.get(Hypothesis, hypothesis_id)
        if not hyp or hyp.run_id != run.id:
            raise AppError(400, "invalid_hypothesis", "Hypothesis does not belong to the latest investigation run")
    if decision == "confirm":
        if inc.status != "awaiting_review":
            raise AppError(409, "invalid_transition", f"Cannot confirm a diagnosis while incident is '{inc.status}'")
        if hyp is None:
            raise AppError(400, "hypothesis_required", "Select the hypothesis you are confirming")
    if decision == "correct" and not (corrected_component and corrected_category):
        raise AppError(400, "correction_required", "A correction needs the actual component and cause category")
    rv = Review(incident_id=inc.id, run_id=run.id, hypothesis_id=hyp.id if hyp else None, decision=decision,
                corrected_component=corrected_component, corrected_category=corrected_category, comment=comment, user_id=user.id)
    db.add(rv)
    db.flush()
    result: dict = {"review_id": rv.id}
    if decision == "confirm":
        transition(inc, "diagnosis_confirmed")
        ra = create_recommendation(db, inc, run, rv, hyp.component, hyp.category, hyp)
        transition(inc, "recovery_approval_pending")
        result["recovery_action_id"] = ra.id
    elif decision == "correct":
        transition(inc, "diagnosis_corrected")
        if reinvestigate:
            result["reinvestigation"] = True
        else:
            ra = create_recommendation(db, inc, run, rv, corrected_component, corrected_category, None)
            transition(inc, "recovery_approval_pending")
            result["recovery_action_id"] = ra.id
    elif decision == "reject":
        transition(inc, "diagnosis_rejected")
        result["reinvestigation"] = reinvestigate
    elif decision == "stop":
        transition(inc, "cancelled")
    audit(db, user.id, f"review.{decision}", "incident", inc.id,
          {"run_id": run.id, "hypothesis_id": rv.hypothesis_id, "corrected": [corrected_component, corrected_category],
           "comment": comment[:300]})
    db.commit()
    if result.get("reinvestigation"):
        from app.api.incidents import enqueue
        n = len(db.scalars(select(InvestigationRun).where(InvestigationRun.incident_id == inc.id,
                                                          InvestigationRun.mode == "traceiq")).all())
        if n >= 5:
            raise AppError(409, "retry_limit", "Reinvestigation limit (5 runs per incident) reached")
        prev = [{"rank": h.rank, "component": h.component, "category": h.category, "description": h.description}
                for h in run.hypotheses]
        ctx = {"engineer_decision": decision, "engineer_comment": comment,
               "engineer_suggested": {"component": corrected_component, "category": corrected_category} if corrected_component else None,
               "previous_hypotheses_rejected_or_corrected": prev}
        new = enqueue(db, inc, user, ctx)
        result["run_id"] = new.id
    return result


def decide_recovery(db: Session, ra: RecoveryAction, user: User, approve: bool, rec_hash: str, comment: str) -> RecoveryAction:
    inc = db.get(Incident, ra.incident_id)
    if ra.status != "pending":
        raise AppError(409, "invalid_transition", f"Recovery action is '{ra.status}', not pending")
    if inc.status != "recovery_approval_pending":
        raise AppError(409, "invalid_transition", f"Incident is '{inc.status}'")
    if rec_hash != ra.recommendation_hash:
        raise AppError(409, "recommendation_changed", "The recommendation changed since you viewed it; review it again")
    ra.status = "approved" if approve else "blocked"
    ra.decided_by, ra.decided_at, ra.decision_comment = user.id, datetime.now(timezone.utc), comment
    ra.approved_hash = rec_hash if approve else None
    transition(inc, "recovery_approved" if approve else "recovery_blocked")
    audit(db, user.id, "recovery.approved" if approve else "recovery.blocked", "recovery_action", ra.id,
          {"incident": inc.id, "version": ra.version, "hash": rec_hash, "comment": comment[:300]})
    db.commit()
    return ra


def reviews_for(db: Session, incident_id: str) -> list[dict]:
    rows = db.execute(select(Review, User.email).join(User, User.id == Review.user_id)
                      .where(Review.incident_id == incident_id).order_by(Review.created_at)).all()
    return [{"id": r.id, "run_id": r.run_id, "hypothesis_id": r.hypothesis_id, "decision": r.decision,
             "corrected_component": r.corrected_component, "corrected_category": r.corrected_category,
             "comment": r.comment, "user_id": r.user_id, "user_email": email, "created_at": r.created_at} for r, email in rows]


def recovery_out(ra: RecoveryAction) -> dict:
    out = {c.name: getattr(ra, c.name) for c in RecoveryAction.__table__.columns}
    out["lab_operation"] = recommend(ra.component, ra.category)["lab_op"]
    return out


def recovery_summary(db: Session, incident_id: str) -> list[dict]:
    return [recovery_out(r) for r in db.scalars(select(RecoveryAction).where(RecoveryAction.incident_id == incident_id)
                                                 .order_by(RecoveryAction.version))]
