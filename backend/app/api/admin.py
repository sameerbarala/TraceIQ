from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.auth.deps import require
from app.auth.security import hash_password, password_problems
from app.core.audit import audit
from app.core.db import get_db
from app.core.errors import AppError
from app.models import AuditLog, User, UserSession
from app.schemas.auth import AdminUserPatch, UserOut
from app.schemas.common import Page

router = APIRouter(prefix="/api", tags=["administration"])


@router.get("/admin/users", response_model=Page[UserOut])
def list_users(q: str | None = Query(default=None, max_length=100), page: int = Query(1, ge=1),
               page_size: int = Query(25, ge=1, le=100), _: User = Depends(require("users.manage")),
               db: Session = Depends(get_db)):
    stmt = select(User)
    if q:
        stmt = stmt.where(or_(User.email.contains(q.lower()), User.display_name.contains(q)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    items = db.scalars(stmt.order_by(User.created_at).offset((page - 1) * page_size).limit(page_size)).all()
    return Page(items=[UserOut.model_validate(u) for u in items], total=total, page=page, page_size=page_size)


@router.patch("/admin/users/{user_id}", response_model=UserOut)
def update_user(user_id: str, body: AdminUserPatch, admin: User = Depends(require("users.manage")),
                db: Session = Depends(get_db)):
    u = db.get(User, user_id)
    if not u:
        raise AppError(404, "not_found", "User not found")
    changes: dict = {}
    if u.id == admin.id and (body.role not in (None, "admin") or body.is_active is False):
        raise AppError(400, "self_lockout", "You cannot demote or deactivate your own account")
    if body.role is not None and body.role != u.role:
        changes["role"] = [u.role, body.role]
        u.role = body.role
    if body.is_active is not None and body.is_active != u.is_active:
        changes["is_active"] = [u.is_active, body.is_active]
        u.is_active = body.is_active
        if not body.is_active:
            for s in db.scalars(select(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))):
                s.revoked_at = datetime.now(timezone.utc)
    if body.reset_password:
        # administrator-assisted reset (no email provider configured)
        if problems := password_problems(body.reset_password):
            raise AppError(422, "weak_password", "Password " + ", ".join(problems))
        u.password_hash = hash_password(body.reset_password)
        for s in db.scalars(select(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))):
            s.revoked_at = datetime.now(timezone.utc)
        changes["password_reset"] = True
    audit(db, admin.id, "admin.user_updated", "user", u.id, changes)
    db.commit()
    return u


@router.get("/audit")
def audit_log(action: str | None = Query(default=None, max_length=60), page: int = Query(1, ge=1),
              page_size: int = Query(50, ge=1, le=100), _: User = Depends(require("audit.view")),
              db: Session = Depends(get_db)):
    stmt = select(AuditLog, User.email).outerjoin(User, User.id == AuditLog.user_id)
    if action:
        stmt = stmt.where(AuditLog.action.startswith(action))
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.execute(stmt.order_by(AuditLog.id.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    return {"items": [{"id": a.id, "user_id": a.user_id, "user_email": email, "action": a.action,
                       "target_type": a.target_type, "target_id": a.target_id, "details": a.details, "ip": a.ip,
                       "created_at": a.created_at} for a, email in rows],
            "total": total, "page": page, "page_size": page_size}
