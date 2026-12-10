from __future__ import annotations

import json

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.auth.deps import require
from app.core.db import get_db
from app.core.errors import AppError
from app.models import Incident, User
from app.reports.service import generate_report

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("")
def list_reports(q: str | None = Query(None, max_length=100), outcome: str | None = Query(None, max_length=32),
                 page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100),
                 _: User = Depends(require("view")), db: Session = Depends(get_db)):
    """Every incident has a report (generated on demand), including failed, cancelled and inconclusive ones."""
    stmt = select(Incident)
    if q:
        stmt = stmt.where(or_(Incident.title.contains(q), Incident.description.contains(q)))
    if outcome:
        stmt = stmt.where(Incident.status == outcome)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.scalars(stmt.order_by(Incident.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return {"items": [{"id": i.id, "number": i.number, "title": i.title, "severity": i.severity, "outcome": i.status,
                       "affected_service": i.affected_service, "created_at": i.created_at, "resolved_at": i.resolved_at}
                      for i in rows], "total": total, "page": page, "page_size": page_size}


@router.get("/{incident_id}")
def get_report(incident_id: str, _: User = Depends(require("view")), db: Session = Depends(get_db)):
    inc = db.get(Incident, incident_id)
    if not inc:
        raise AppError(404, "not_found", "Incident not found")
    rep = generate_report(db, inc)
    return {"id": rep.id, "incident_id": inc.id, "title": rep.title, "outcome": rep.outcome,
            "generated_at": rep.generated_at, "content": rep.content}


@router.get("/{incident_id}/export")
def export(incident_id: str, format: str = Query("json", pattern="^(json|pdf)$"), _: User = Depends(require("view")),
           db: Session = Depends(get_db)):
    inc = db.get(Incident, incident_id)
    if not inc:
        raise AppError(404, "not_found", "Incident not found")
    rep = generate_report(db, inc)
    if format == "pdf":
        raise AppError(501, "not_implemented", "PDF export is not implemented yet; use JSON or the browser's Print to PDF")
    return Response(json.dumps(rep.content, indent=2, default=str), media_type="application/json",
                    headers={"content-disposition": f'attachment; filename="traceiq-incident-{inc.number}.json"'})
