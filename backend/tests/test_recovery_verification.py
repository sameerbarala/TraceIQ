import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, IncidentReport
from app.recovery import verification
from tests import fakes
from tests.test_engine import create_incident, run_worker, start


@pytest.mark.parametrize("state,requested,succeeded,ms,passed", [
    ("healthy", 5, 5, 120, True),
    ("healthy", 5, 5, 2200, False),
    ("healthy", 5, 0, 5000, False),
    ("unknown", 5, 5, 120, False),
    ("healthy", 0, 0, 0, False),
])
async def test_latency_verification_requires_reachable_services_and_fresh_fast_paid_orders(
    monkeypatch, state, requested, succeeded, ms, passed,
):
    async def health(services):
        return {s["id"]: {"status": state} for s in services}

    async def db():
        return {"status": "reachable"}

    async def traffic(*args, **kwargs):
        return {"requested": requested, "succeeded": succeeded,
                "samples": [{"status": "paid", "ms": ms}] * succeeded}

    async def prom(*args):
        return []

    monkeypatch.setattr(verification.sources, "check_health", health)
    monkeypatch.setattr(verification, "check_database_availability", db)
    monkeypatch.setattr(verification, "generate_traffic", traffic)
    monkeypatch.setattr(verification.sources, "prom_query", prom)
    result = await verification.verify_system(category="latency")
    assert result["passed"] is passed
    assert result["recent_5xx_rate_per_s_1m_window"] is None
    if requested == succeeded == 5:
        assert result["checkout_latency"]["max_ms"] == ms
        assert result["checks"]["fresh_checkout_latency_within_limit"] is (ms <= 1500)


def test_separate_approval_and_verification_history_persist_in_report(engineer, monkeypatch):
    from app.api import recovery
    from app.lab import service as lab

    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    incident = create_incident(engineer)
    run_id = start(engineer, incident["id"])
    run_worker(run_id, fakes.FakeGeminiClient([fakes.output([fakes.hypothesis(
        component="payment-service", category="latency", sup=["E001", "E002", "E003"])])]))
    run = engineer.get(f"/api/investigations/{run_id}").json()
    assert run["run"]["status"] == "completed"
    review = engineer.post(f"/api/incidents/{incident['id']}/review",
                           json={"decision": "confirm", "hypothesis_id": run["hypotheses"][0]["id"]})
    assert review.status_code == 200, review.text
    rid = review.json()["recovery_action_id"]
    path = f"/api/recovery/{rid}"
    performed = []

    async def operation(op):
        performed.append(op)
        return {"success": True}

    outcomes = iter([False, True])

    async def verify(*, category):
        assert category == "latency"
        passed = next(outcomes)
        return {"passed": passed, "checks": {"fresh_checkout_latency_within_limit": passed},
                "started_at": fakes.now().isoformat(), "finished_at": fakes.now().isoformat()}

    monkeypatch.setattr(lab, "perform_recovery_op", operation)
    monkeypatch.setattr(recovery, "verify_system", verify)
    assert engineer.post(path + "/perform").status_code == 403
    assert engineer.post(path + "/verify").status_code == 409
    rec_hash = engineer.get(path).json()["recommendation_hash"]
    assert engineer.post(path + "/approve", json={"recommendation_hash": rec_hash}).json()["status"] == "approved"
    assert not performed
    assert engineer.post(path + "/verify").json()["incident_status"] == "recovery_unsuccessful"
    assert engineer.post(path + "/perform").json()["success"]
    assert performed == ["clear_latency:payment"]
    assert engineer.post(path + "/verify").json()["incident_status"] == "resolved"
    with SessionLocal() as db:
        report = db.scalar(select(IncidentReport).where(IncidentReport.incident_id == incident["id"]))
        attempts = report.content["recovery_actions"][0]["verification"]["attempts"]
        assert [attempt["passed"] for attempt in attempts] == [False, True]
        events = db.scalars(select(AuditLog).where(AuditLog.target_id == rid)).all()
        assert [event.details["passed"] for event in events if event.action == "recovery.verified"] == [False, True]
