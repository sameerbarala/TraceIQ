from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.gemini.pricing import backfill_costs, estimate_cost
from app.models import EvaluationResult, EvaluationRun, Hypothesis, Incident, InvestigationRun, User


def _case(db, observations: str, component: str) -> InvestigationRun:
    now = datetime.now(timezone.utc)
    inc = Incident(number=(db.scalar(select(func.max(Incident.number))) or 0) + 1, title=f"case {component}", description="d",
                   affected_service="api-gateway", severity="sev2", window_start=now - timedelta(minutes=5), window_end=now,
                   observations=observations, created_by=db.scalar(select(User.id).limit(1)), status="awaiting_review")
    db.add(inc)
    db.flush()
    run = InvestigationRun(incident_id=inc.id, status="completed", model="gemini-3.5-flash-lite", input_tokens=10_000, output_tokens=1_000)
    db.add(run)
    db.flush()
    db.add(Hypothesis(run_id=run.id, rank=1, component=component, category="internal_error", description="d", reasoning="r", uncertainty="u"))
    db.commit()
    return run


def test_prices_are_per_model_and_unknown_models_have_none():
    assert estimate_cost(1_000_000, 1_000_000, "gemini-3.5-flash-lite") == 2.8
    assert estimate_cost(1_000_000, 0, "gemini-3.6-flash", datetime(2026, 12, 31)) == 0.75
    assert estimate_cost(1_000_000, 0, "gemini-3.6-flash", datetime(2027, 1, 1)) == 1.5
    assert estimate_cost(1, 1, "some-other-model") is None and estimate_cost(1, 1, None) is None


def test_benchmark_cases_stay_out_of_the_dashboard(engineer):
    before = engineer.get("/api/dashboard").json()["incidents"]["active"]
    with SessionLocal() as db:
        _case(db, "", "payment-service")
        _case(db, "[benchmark abc]", "postgresql")  # newer, but opened by the evaluation runner
        backfill_costs(db)
    d = engineer.get("/api/dashboard").json()
    assert d["incidents"]["active"] == before + 1
    assert d["latest_diagnosis"]["component"] == "payment-service" and d["latest_diagnosis"]["evidence_cited"] == 0
    assert d["latest_diagnosis"]["estimated_cost_usd"] == 0.0055
    assert "case postgresql" not in [i["title"] for i in d["recent_incidents"]]
    all_, own = (engineer.get("/api/incidents", params={"include_benchmark": b}).json()["total"] for b in (True, False))
    assert all_ == own + 1


def test_backfill_adds_cost_without_changing_scores():
    with SessionLocal() as db:
        ev = EvaluationRun(model="gemini-3.5-flash-lite", status="completed",
                           summary={"traceiq": {"evaluated": 1, "top1_accuracy": 0.5}, "baseline": {"evaluated": 0}, "skipped": []})
        db.add(ev)
        db.flush()
        db.add(EvaluationResult(evaluation_run_id=ev.id, scenario_id="F05", approach="traceiq", status="completed", input_tokens=10_000, output_tokens=1_000))
        db.commit()
        backfill_costs(db)
        db.refresh(ev)
        assert ev.summary["traceiq"] == {"evaluated": 1, "top1_accuracy": 0.5, "total_estimated_cost_usd": 0.0055}
        db.delete(ev)
        db.commit()
