from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.security import constant_eq, hash_token
from app.core.db import get_db
from app.core.errors import AppError
from app.models import User, UserSession

COOKIE = "traceiq_session"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

# permission -> roles that hold it (enforced server-side on every endpoint)
PERMISSIONS: dict[str, set[str]] = {
    "view": {"admin", "engineer", "viewer"},
    "incident.write": {"admin", "engineer"},
    "investigate": {"admin", "engineer"},
    "review": {"admin", "engineer"},
    "recovery.decide": {"admin", "engineer"},
    "lab": {"admin"},
    "evaluation.run": {"admin"},
    "users.manage": {"admin"},
    "audit.view": {"admin"},
}


def current_session(request: Request, db: Session = Depends(get_db)) -> UserSession:
    token = request.cookies.get(COOKIE)
    if not token:
        raise AppError(401, "unauthorized", "Not signed in")
    sess = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    now = datetime.now(timezone.utc)
    if not sess or sess.revoked_at or sess.expires_at <= now:
        raise AppError(401, "session_expired", "Your session has expired. Please sign in again.")
    if not sess.user.is_active:
        raise AppError(403, "account_disabled", "This account has been deactivated")
    if request.method not in SAFE_METHODS:
        header = request.headers.get("x-csrf-token", "")
        if not header or not constant_eq(header, sess.csrf_token):
            raise AppError(403, "csrf_failed", "Missing or invalid CSRF token")
    return sess


def current_user(sess: UserSession = Depends(current_session)) -> User:
    return sess.user


def require(permission: str) -> Callable[..., User]:
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in PERMISSIONS[permission]:
            raise AppError(403, "forbidden", f"Your role ({user.role}) cannot perform this action")
        return user
    return dep
