from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.common import ORM

EMAIL_RE = r"^[^@\s]{1,64}@[^@\s]{1,190}\.[A-Za-z]{2,}$"


class RegisterIn(BaseModel):
    email: str = Field(pattern=EMAIL_RE, max_length=254)
    display_name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=128)


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=128)


class ProfileIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=80)


class ChangePasswordIn(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(max_length=128)


class UserOut(ORM):
    id: str
    email: str
    display_name: str
    role: str
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None


class MeOut(BaseModel):
    user: UserOut
    csrf_token: str
    expires_at: datetime
    permissions: list[str]


class AdminUserPatch(BaseModel):
    role: str | None = Field(default=None, pattern="^(admin|engineer|viewer)$")
    is_active: bool | None = None
    reset_password: str | None = Field(default=None, max_length=128)
