from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.models import AuditLog


def audit(db: Session, user_id: str | None, action: str, target_type: str | None = None,
          target_id: str | None = None, details: dict[str, Any] | None = None, ip: str | None = None) -> None:
    db.add(AuditLog(user_id=user_id, action=action, target_type=target_type, target_id=target_id,
                    details=details or {}, ip=ip))
