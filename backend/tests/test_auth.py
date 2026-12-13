import uuid
from datetime import datetime, timedelta, timezone

from app.auth.security import hash_password, verify_password
from app.core.db import SessionLocal
from app.models import User, UserSession


def _email():
    return f"u{uuid.uuid4().hex[:8]}@example.org"


def test_password_hash_is_argon2id():
    h = hash_password("Secret12345")
    assert h.startswith("$argon2id$") and verify_password(h, "Secret12345") and not verify_password(h, "nope")


def test_register_defaults_to_viewer_and_me(anon):
    r = anon.post("/api/auth/register", json={"email": _email(), "display_name": "V", "password": "GoodPass123"})
    assert r.status_code == 201
    assert r.json()["user"]["role"] == "viewer"
    assert "traceiq_session" in anon.cookies
    me = anon.get("/api/auth/me").json()
    assert me["permissions"] == ["view"]


def test_register_rejects_weak_password_and_duplicate(anon):
    assert anon.post("/api/auth/register", json={"email": _email(), "display_name": "V", "password": "short"}).status_code == 422
    e = _email()
    assert anon.post("/api/auth/register", json={"email": e, "display_name": "V", "password": "GoodPass123"}).status_code == 201
    r = anon.post("/api/auth/register", json={"email": e, "display_name": "V", "password": "GoodPass123"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "email_taken"


def test_login_failure_and_rate_limit(client_factory):
    c = client_factory()
    e = _email()
    c.post("/api/auth/register", json={"email": e, "display_name": "R", "password": "GoodPass123"})
    c2 = client_factory()
    for _ in range(3):
        assert c2.post("/api/auth/login", json={"email": e, "password": "wrong"}).status_code == 401
    assert c2.post("/api/auth/login", json={"email": e, "password": "GoodPass123"}).status_code == 429


def test_csrf_required_for_unsafe_methods(admin):
    token = admin.headers.pop("x-csrf-token")
    r = admin.patch("/api/auth/profile", json={"display_name": "X"})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_failed"
    admin.headers["x-csrf-token"] = token
    assert admin.patch("/api/auth/profile", json={"display_name": "Administrator"}).status_code == 200


def test_logout_invalidates_session(client_factory):
    from tests.conftest import login
    c = login(client_factory(), "eng@example.org", "EngineerPass123")
    cookie = c.cookies.get("traceiq_session")
    assert c.post("/api/auth/logout").status_code == 204
    c.cookies.set("traceiq_session", cookie)
    assert c.get("/api/auth/me").status_code == 401


def test_session_expiry(engineer):
    with SessionLocal() as db:
        for s in db.query(UserSession).all():
            if s.user.email == "eng@example.org" and s.revoked_at is None:
                s.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    r = engineer.get("/api/auth/me")
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_expired"


def test_rbac_admin_endpoints(admin, client_factory):
    from tests.conftest import login
    eng = login(client_factory(), "eng@example.org", "EngineerPass123")
    assert eng.get("/api/admin/users").status_code == 403
    assert eng.get("/api/audit").status_code == 403
    assert admin.get("/api/admin/users").status_code == 200
    assert admin.get("/api/audit").json()["total"] > 0


def test_admin_role_change_and_deactivation(admin, client_factory):
    c = client_factory()
    e = _email()
    uid = c.post("/api/auth/register", json={"email": e, "display_name": "D", "password": "GoodPass123"}).json()["user"]["id"]
    assert admin.patch(f"/api/admin/users/{uid}", json={"role": "engineer"}).json()["role"] == "engineer"
    assert c.get("/api/auth/me").json()["user"]["role"] == "engineer"
    admin.patch(f"/api/admin/users/{uid}", json={"is_active": False})
    assert c.get("/api/auth/me").status_code == 401  # sessions revoked
    me = admin.get("/api/auth/me").json()["user"]["id"]
    assert admin.patch(f"/api/admin/users/{me}", json={"role": "viewer"}).status_code == 400


def test_change_password(client_factory):
    from tests.conftest import login
    c = client_factory()
    e = _email()
    c.post("/api/auth/register", json={"email": e, "display_name": "P", "password": "GoodPass123"})
    c.headers["x-csrf-token"] = c.get("/api/auth/me").json()["csrf_token"]
    assert c.post("/api/auth/change-password", json={"current_password": "bad", "new_password": "NewPass12345"}).status_code == 400
    assert c.post("/api/auth/change-password", json={"current_password": "GoodPass123", "new_password": "NewPass12345"}).status_code == 204
    login(client_factory(), e, "NewPass12345")
    with SessionLocal() as db:
        assert db.query(User).filter_by(email=e).one().password_hash.startswith("$argon2id$")


def test_register_explains_what_is_wrong_and_trims_input(anon):
    def post(**kw):
        return anon.post("/api/auth/register", json={"email": _email(), "display_name": "V", "password": "GoodPass123", **kw})
    r = post(email="name@nodomain")
    assert r.status_code == 422 and "email address" in r.json()["error"]["message"]
    r = post(display_name="   ")
    assert r.status_code == 422 and "name" in r.json()["error"]["message"]
    e = _email()
    r = post(email=f"  {e.upper()} ", display_name="  Asha  ")
    assert r.status_code == 201 and r.json()["user"]["email"] == e.lower() and r.json()["user"]["display_name"] == "Asha"
