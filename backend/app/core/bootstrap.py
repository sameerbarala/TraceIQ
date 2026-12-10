"""Create the initial administrator and the optional judge demo account from environment variables.
Run: uv run python -m app.core.bootstrap   (also executed on API startup; idempotent)."""
from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.security import hash_password, password_problems
from app.core.audit import audit
from app.core.config import get_settings
from app.models import User

log = logging.getLogger("traceiq")


def ensure_user(db: Session, email: str, password: str, role: str, name: str) -> str:
    email = email.lower().strip()
    if not email or not password:
        return "skipped (not configured)"
    if problems := password_problems(password):
        return f"skipped ({email}: password {', '.join(problems)})"
    if db.scalar(select(User).where(User.email == email)):
        return f"exists ({email})"
    u = User(email=email, display_name=name, password_hash=hash_password(password), role=role)
    db.add(u)
    db.flush()
    audit(db, None, "bootstrap.user_created", "user", u.id, {"role": role})
    db.commit()
    return f"created {role} {email}"


def bootstrap(db: Session) -> list[str]:
    s = get_settings()
    return [ensure_user(db, s.bootstrap_admin_email, s.bootstrap_admin_password, "admin", "Administrator"),
            ensure_user(db, s.demo_user_email, s.demo_user_password, "engineer", "Judge Demo")]


if __name__ == "__main__":
    from app.core.db import SessionLocal
    from app.core.registry import sync_registry
    with SessionLocal() as db:
        sync_registry(db)
        for line in bootstrap(db):
            print(line)
