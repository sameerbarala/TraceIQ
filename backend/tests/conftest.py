from __future__ import annotations

import os
import tempfile

# Kept only for the opt-in `-m live` test; every other test runs with a blank key.
os.environ["LIVE_GEMINI_API_KEY"] = os.environ.get("GEMINI_API_KEY", "")
_tmp = tempfile.mkdtemp()
os.environ.update({
    "DATABASE_URL": f"sqlite:///{_tmp}/test.db", "SECRET_KEY": "test", "RUN_WORKER": "false",
    "BOOTSTRAP_ADMIN_EMAIL": "admin@example.org", "BOOTSTRAP_ADMIN_PASSWORD": "AdminPass123",
    "DEMO_USER_EMAIL": "eng@example.org", "DEMO_USER_PASSWORD": "EngineerPass123",
    "GEMINI_API_KEY": "", "LAB_TOKEN": "test-lab-token", "LOGIN_MAX_ATTEMPTS": "3",
    "SHOPIQ_LOG_DIR": f"{_tmp}/logs", "GROUND_TRUTH_FILE": os.path.join(os.path.dirname(__file__), "../../evaluation/ground-truth/ground-truth.json"), "FAULT_SCENARIOS_FILE": os.path.join(os.path.dirname(__file__), "../../fault-lab/scenarios/scenarios.json"), "PROMETHEUS_URL": "http://prometheus.invalid", "JAEGER_URL": "http://jaeger.invalid",
})

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client_factory():
    clients = []

    def make() -> TestClient:
        c = TestClient(app)
        c.__enter__()
        clients.append(c)
        return c
    yield make
    for c in clients:
        c.__exit__(None, None, None)


def login(c: TestClient, email: str, password: str) -> TestClient:
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    c.headers["x-csrf-token"] = r.json()["csrf_token"]
    return c


@pytest.fixture
def admin(client_factory):
    return login(client_factory(), "admin@example.org", "AdminPass123")


@pytest.fixture
def engineer(client_factory):
    return login(client_factory(), "eng@example.org", "EngineerPass123")


@pytest.fixture
def anon(client_factory):
    return client_factory()
