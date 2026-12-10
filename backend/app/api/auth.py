from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.auth.deps import COOKIE, PERMISSIONS, current_session, current_user
from app.auth.security import hash_password, hash_token, new_token, password_problems, verify_password
from app.core.audit import audit
from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import AppError
from app.models import LoginAttempt, User, UserSession
from app.schemas.auth import ChangePasswordIn, LoginIn, MeOut, ProfileIn, RegisterIn, UserOut

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _me(sess: UserSession) -> MeOut:
    perms = sorted(p for p, roles in PERMISSIONS.items() if sess.user.role in roles)
    return MeOut(user=UserOut.model_validate(sess.user), csrf_token=sess.csrf_token, expires_at=sess.expires_at,
                 permissions=perms)


def create_session(db: Session, user: User, response: Response) -> UserSession:
    s = get_settings()
    token = new_token()
    sess = UserSession(user_id=user.id, token_hash=hash_token(token), csrf_token=new_token(),
                       expires_at=datetime.now(timezone.utc) + timedelta(minutes=s.session_ttl_minutes))
    db.add(sess)
    response.set_cookie(COOKIE, token, httponly=True, secure=s.cookie_secure, samesite="strict",
                        max_age=s.session_ttl_minutes * 60, path="/")
    return sess


@router.post("/register", response_model=MeOut, status_code=201)
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    if problems := password_problems(body.password):
        raise AppError(422, "weak_password", "Password " + ", ".join(problems))
    email = body.email.lower().strip()
    if db.scalar(select(User).where(User.email == email)):
        raise AppError(409, "email_taken", "An account with this email already exists")
    user = User(email=email, display_name=body.display_name.strip(), password_hash=hash_password(body.password),
                role="viewer")  # new registrations are always Viewer
    db.add(user)
    db.flush()
    sess = create_session(db, user, response)
    audit(db, user.id, "auth.register", "user", user.id, ip=request.client.host if request.client else None)
    db.commit()
    db.refresh(sess)
    return _me(sess)


@router.post("/login", response_model=MeOut)
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    s = get_settings()
    email = body.email.lower().strip()
    ip = request.client.host if request.client else "unknown"
    key = f"{ip}|{email}"
    since = datetime.now(timezone.utc) - timedelta(seconds=s.login_window_seconds)
    db.execute(delete(LoginAttempt).where(LoginAttempt.created_at < since))
    recent = db.scalar(select(func.count()).select_from(LoginAttempt).where(LoginAttempt.key == key))
    if recent >= s.login_max_attempts:
        db.commit()
        raise AppError(429, "rate_limited", "Too many failed sign-in attempts. Try again in a few minutes.")
    user = db.scalar(select(User).where(User.email == email))
    if not user or not verify_password(user.password_hash, body.password):
        db.add(LoginAttempt(key=key))
        audit(db, user.id if user else None, "auth.login_failed", "user", email, ip=ip)
        db.commit()
        raise AppError(401, "invalid_credentials", "Incorrect email or password")
    if not user.is_active:
        raise AppError(403, "account_disabled", "This account has been deactivated. Contact an administrator.")
    db.execute(delete(LoginAttempt).where(LoginAttempt.key == key))
    user.last_login_at = datetime.now(timezone.utc)
    sess = create_session(db, user, response)
    audit(db, user.id, "auth.login", "user", user.id, ip=ip)
    db.commit()
    db.refresh(sess)
    return _me(sess)


@router.post("/logout", status_code=204)
def logout(response: Response, sess: UserSession = Depends(current_session), db: Session = Depends(get_db)):
    s = db.get(UserSession, sess.id)
    s.revoked_at = datetime.now(timezone.utc)
    audit(db, sess.user_id, "auth.logout", "user", sess.user_id)
    db.commit()
    response.delete_cookie(COOKIE, path="/")
    response.status_code = 204
    return response


@router.get("/me", response_model=MeOut)
def me(sess: UserSession = Depends(current_session)):
    return _me(sess)


@router.patch("/profile", response_model=UserOut)
def profile(body: ProfileIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    u = db.get(User, user.id)
    u.display_name = body.display_name.strip()
    audit(db, u.id, "auth.profile_updated", "user", u.id)
    db.commit()
    return u


@router.post("/change-password", status_code=204)
def change_password(body: ChangePasswordIn, sess: UserSession = Depends(current_session), db: Session = Depends(get_db)):
    u = db.get(User, sess.user_id)
    if not verify_password(u.password_hash, body.current_password):
        raise AppError(400, "invalid_password", "Current password is incorrect")
    if problems := password_problems(body.new_password):
        raise AppError(422, "weak_password", "New password " + ", ".join(problems))
    u.password_hash = hash_password(body.new_password)
    # revoke every other session of this user
    now = datetime.now(timezone.utc)
    for other in db.scalars(select(UserSession).where(UserSession.user_id == u.id, UserSession.id != sess.id,
                                                      UserSession.revoked_at.is_(None))):
        other.revoked_at = now
    audit(db, u.id, "auth.password_changed", "user", u.id)
    db.commit()
    return Response(status_code=204)
