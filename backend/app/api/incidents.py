from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, not_, or_, select
from sqlalchemy.orm import Session

from app.auth.deps import require
from app.core.audit import audit
from app.core.db import get_db
from app.core.errors import AppError
from app.models import BENCHMARK_MARK, DiagnosticCheck, Evidence, Hypothesis, Incident, InvestigationRun, User
from app.schemas.common import Page
from app.schemas.incidents import DiagnosticOut, EvidenceOut, HypothesisOut, IncidentIn, IncidentOut, RunOut

router = APIRouter(prefix="/api", tags=["incidents"])
ACTIVE_RUN = ("queued", "running")
STARTABLE = ("created", "inconclusive", "failed", "cancelled", "diagnosis_corrected", "diagnosis_rejected",
             "awaiting_review", "recovery_unsuccessful")


def get_incident(db: Session, incident_id: str) -> Incident:
    inc = db.get(Incident, incident_id)
    if not inc:
        raise AppError(404, "not_found", "Incident not found")
    return inc


@router.post("/incidents", response_model=IncidentOut, status_code=201)
def create_incident(body: IncidentIn, user: User = Depends(require("incident.write")), db: Session = Depends(get_db)):
    if body.relative_minutes:
        end = datetime.now(timezone.utc)
        start = end - timedelta(minutes=body.relative_minutes)
    else:
        start, end = body.window_start, body.window_end
        if start.tzinfo is None:
            start, end = start.replace(tzinfo=timezone.utc), end.replace(tzinfo=timezone.utc)
    number = (db.scalar(select(func.max(Incident.number))) or 0) + 1
    inc = Incident(number=number, title=body.title.strip(), description=body.description.strip(),
                   affected_service=body.affected_service, severity=body.severity, window_start=start, window_end=end,
                   observations=body.observations, created_by=user.id)
    db.add(inc)
    db.flush()
    audit(db, user.id, "incident.created", "incident", inc.id, {"number": number})
    db.commit()
    return inc


@router.get("/incidents", response_model=Page[IncidentOut])
def list_incidents(q: str | None = Query(None, max_length=100), severity: str | None = Query(None, pattern="^sev[1-4]$"),
                   status: str | None = Query(None, max_length=32), date_from: datetime | None = None,
                   date_to: datetime | None = None, include_benchmark: bool = True, page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                   _: User = Depends(require("view")), db: Session = Depends(get_db)):
    stmt = select(Incident)
    if q:
        stmt = stmt.where(or_(Incident.title.contains(q), Incident.description.contains(q)))
    if not include_benchmark:
        stmt = stmt.where(not_(Incident.observations.startswith(BENCHMARK_MARK, autoescape=True)))
    if severity:
        stmt = stmt.where(Incident.severity == severity)
    if status:
        stmt = stmt.where(Incident.status.in_(status.split(",")))
    if date_from:
        stmt = stmt.where(Incident.created_at >= date_from)
    if date_to:
        stmt = stmt.where(Incident.created_at <= date_to)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    items = db.scalars(stmt.order_by(Incident.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return Page(items=[IncidentOut.model_validate(i) for i in items], total=total, page=page, page_size=page_size)


@router.get("/incidents/{incident_id}")
def incident_detail(incident_id: str, _: User = Depends(require("view")), db: Session = Depends(get_db)):
    from app.recovery.service import recovery_summary, reviews_for
    inc = get_incident(db, incident_id)
    runs = db.scalars(select(InvestigationRun).where(InvestigationRun.incident_id == inc.id, InvestigationRun.mode == "traceiq")
                      .order_by(InvestigationRun.created_at.desc())).all()
    return {"incident": IncidentOut.model_validate(inc), "runs": [RunOut.model_validate(r) for r in runs],
            "reviews": reviews_for(db, inc.id), "recovery": recovery_summary(db, inc.id)}


@router.post("/incidents/{incident_id}/investigate", response_model=RunOut, status_code=202)
def start_investigation(incident_id: str, user: User = Depends(require("investigate")), db: Session = Depends(get_db)):
    inc = get_incident(db, incident_id)
    active = db.scalar(select(InvestigationRun).where(InvestigationRun.incident_id == inc.id,
                                                      InvestigationRun.status.in_(ACTIVE_RUN)))
    if active:
        raise AppError(409, "investigation_active", "An investigation is already running for this incident",
                       {"run_id": active.id})
    if inc.status not in STARTABLE:
        raise AppError(409, "invalid_state", f"Cannot start an investigation while incident is '{inc.status}'")
    return enqueue(db, inc, user)


def enqueue(db: Session, inc: Incident, user: User | None, context: dict | None = None) -> InvestigationRun:
    version = (db.scalar(select(func.max(InvestigationRun.version)).where(InvestigationRun.incident_id == inc.id,
                                                                          InvestigationRun.mode == "traceiq")) or 0) + 1
    run = InvestigationRun(incident_id=inc.id, version=version, mode="traceiq", status="queued",
                           created_by=user.id if user else None, reinvestigation_context=context,
                           stage_log=[{"stage": "queued", "at": datetime.now(timezone.utc).isoformat(), "detail": ""}])
    db.add(run)
    inc.status = "queued"
    db.flush()
    audit(db, user.id if user else None, "investigation.queued", "investigation", run.id, {"incident": inc.id, "version": version})
    db.commit()
    return run


@router.get("/investigations/{run_id}/status", response_model=RunOut)
def run_status(run_id: str, _: User = Depends(require("view")), db: Session = Depends(get_db)):
    run = db.get(InvestigationRun, run_id)
    if not run:
        raise AppError(404, "not_found", "Investigation not found")
    return run


@router.get("/investigations/{run_id}")
def run_results(run_id: str, _: User = Depends(require("view")), db: Session = Depends(get_db)):
    run = db.get(InvestigationRun, run_id)
    if not run:
        raise AppError(404, "not_found", "Investigation not found")
    hyps = db.scalars(select(Hypothesis).where(Hypothesis.run_id == run.id).order_by(Hypothesis.rank)).all()
    diags = db.scalars(select(DiagnosticCheck).where(DiagnosticCheck.run_id == run.id).order_by(DiagnosticCheck.created_at)).all()
    ev = db.scalars(select(Evidence).where(Evidence.run_id == run.id).order_by(Evidence.code)).all()
    return {"run": RunOut.model_validate(run), "hypotheses": [HypothesisOut.model_validate(h) for h in hyps],
            "diagnostics": [DiagnosticOut.model_validate(d) for d in diags],
            "evidence": [EvidenceOut.model_validate(e) for e in ev]}


@router.post("/investigations/{run_id}/cancel", response_model=RunOut)
def cancel(run_id: str, user: User = Depends(require("investigate")), db: Session = Depends(get_db)):
    run = db.get(InvestigationRun, run_id)
    if not run:
        raise AppError(404, "not_found", "Investigation not found")
    if run.status not in ACTIVE_RUN:
        raise AppError(409, "not_active", f"Investigation is already {run.status}")
    run.cancel_requested = True
    if run.status == "queued":
        run.status = "cancelled"
        run.error = "cancelled by user before start"
        run.finished_at = datetime.now(timezone.utc)
        db.get(Incident, run.incident_id).status = "cancelled"
    audit(db, user.id, "investigation.cancel_requested", "investigation", run.id)
    db.commit()
    return run


@router.post("/investigations/{run_id}/retry", response_model=RunOut, status_code=202)
def retry(run_id: str, user: User = Depends(require("investigate")), db: Session = Depends(get_db)):
    run = db.get(InvestigationRun, run_id)
    if not run:
        raise AppError(404, "not_found", "Investigation not found")
    if run.status not in ("failed", "inconclusive", "cancelled"):
        raise AppError(409, "not_retryable", "Only failed, inconclusive or cancelled investigations can be retried")
    inc = db.get(Incident, run.incident_id)
    n = db.scalar(select(func.count()).select_from(InvestigationRun).where(InvestigationRun.incident_id == inc.id,
                                                                            InvestigationRun.mode == "traceiq"))
    if n >= 5:
        raise AppError(409, "retry_limit", "Retry limit (5 runs per incident) reached")
    return start_investigation(inc.id, user, db)


@router.get("/incidents/{incident_id}/evidence", response_model=list[EvidenceOut])
def incident_evidence(incident_id: str, run_id: str | None = None, _: User = Depends(require("view")),
                      db: Session = Depends(get_db)):
    inc = get_incident(db, incident_id)
    if run_id is None:
        run = db.scalar(select(InvestigationRun).where(InvestigationRun.incident_id == inc.id, InvestigationRun.mode == "traceiq")
                        .order_by(InvestigationRun.created_at.desc()))
        if not run:
            return []
        run_id = run.id
    return db.scalars(select(Evidence).join(InvestigationRun).where(Evidence.run_id == run_id,
                                                                     InvestigationRun.incident_id == inc.id).order_by(Evidence.code)).all()


@router.get("/evidence/{evidence_id}")
def evidence_detail(evidence_id: str, _: User = Depends(require("view")), db: Session = Depends(get_db)):
    from app.models import HypothesisEvidence
    e = db.get(Evidence, evidence_id)
    if not e:
        raise AppError(404, "not_found", "Evidence not found")
    links = db.execute(select(HypothesisEvidence, Hypothesis).join(Hypothesis).where(HypothesisEvidence.evidence_id == e.id)).all()
    return {"evidence": EvidenceOut.model_validate(e),
            "associations": [{"hypothesis_id": h.id, "rank": h.rank, "component": h.component, "category": h.category,
                              "relation": link.relation, "valid": link.valid, "check_notes": link.check_notes}
                             for link, h in links]}
