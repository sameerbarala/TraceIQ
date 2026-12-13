"""The status probe must report a listed-but-retired model as unusable. Uses a TEST DOUBLE for the SDK client."""
from types import SimpleNamespace

import pytest
from google.genai import errors

from app.gemini import client as gc


@pytest.mark.parametrize("retired", [True, False])
async def test_probe_uses_generation_and_caches(monkeypatch, retired):
    calls = []

    async def generate_content(**kw):
        calls.append(kw)
        if retired:
            raise errors.ClientError(404, {"error": {"code": 404, "message": "no longer available", "status": "NOT_FOUND"}})
        return SimpleNamespace(text="ok")

    fake = SimpleNamespace(model="m", _client=SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(
        generate_content=generate_content))))
    monkeypatch.setattr(gc, "GeminiClient", lambda: fake)
    monkeypatch.setattr(gc, "_probe_cache", {})
    ok, detail = await gc.probe_model()
    assert ok is (not retired)
    assert ("model_not_found" in detail) is retired
    assert await gc.probe_model() == (ok, detail)
    assert len(calls) == 1


def test_wire_schema_drops_limits_but_keeps_enums():
    import json

    from app.gemini.schemas import InvestigationOut
    full = InvestigationOut.model_json_schema()
    wire = gc.wire_schema(full)
    text = json.dumps(wire)
    assert not any(f'"{k}"' in text for k in ("maxLength", "maxItems", "minimum", "maximum"))
    hyp = wire["$defs"]["HypothesisOut"]
    assert hyp["required"] == full["$defs"]["HypothesisOut"]["required"]
    assert hyp["properties"]["probable_cause"]["description"] == "at most 600 characters"
    assert wire["$defs"]["Component"]["enum"] == full["$defs"]["Component"]["enum"]


@pytest.mark.parametrize("quota_id,kind,retryable", [
    ("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "quota_exhausted", False),
    ("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "rate_limited", True)])
def test_daily_quota_is_not_retried(quota_id, kind, retryable):
    exc = errors.ClientError(429, {"error": {"code": 429, "message": "You exceeded your current quota", "status": "RESOURCE_EXHAUSTED",
                                             "details": [{"violations": [{"quotaId": quota_id}]}]}})
    err = gc._classify(exc)
    assert (err.kind, err.retryable) == (kind, retryable)


async def test_benchmark_stops_and_resets_when_daily_quota_is_gone(client_factory, monkeypatch):
    """TEST DOUBLES for the lab, telemetry and Gemini; checks only the stop behaviour."""
    from sqlalchemy import select

    from app.core.db import SessionLocal
    from app.evaluation import runner
    from app.models import EvaluationResult, EvaluationRun, User
    from tests import fakes

    client_factory()
    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    resets = []

    async def reset():
        resets.append(1)

    async def ok(*a, **k):
        return {"success": True}
    monkeypatch.setattr(runner.lab, "reset_all", reset)
    monkeypatch.setattr(runner.lab, "generate_traffic", ok)
    monkeypatch.setattr(runner.lab, "apply_scenario", ok)
    for name in ("SETTLE_SECONDS", "QUIET_SECONDS", "BASELINE_SECONDS", "LOOKBACK_SECONDS"):
        monkeypatch.setattr(runner, name, 0)
    monkeypatch.setattr(runner, "_export", lambda *a: None)
    with SessionLocal() as db:
        ev = EvaluationRun(model="fake", scenario_ids=["F03", "F05"], order_seed=1, created_by=db.scalar(select(User.id).limit(1)))
        db.add(ev)
        db.commit()
        eid = ev.id
    await runner.run_evaluation(eid, llm=fakes.FakeGeminiClient([fakes.raise_error("quota_exhausted")]))
    with SessionLocal() as db:
        ev = db.get(EvaluationRun, eid)
        assert ev.status == "failed" and "QuotaExhausted" in ev.error
        assert len(db.scalars(select(EvaluationResult).where(EvaluationResult.evaluation_run_id == eid)).all()) == 1
    assert len(resets) == 2  # before injection and again after the stop


async def test_benchmark_telemetry_starts_after_previous_fault_has_aged_out(client_factory, monkeypatch):
    """TEST DOUBLES with a fake clock: the earliest telemetry read must be more than one 1-minute Prometheus rate
    window after the reset."""
    from datetime import datetime, timedelta, timezone

    from app.evaluation import runner

    client_factory()
    clock = [datetime(2026, 1, 1, tzinfo=timezone.utc)]
    seen = {}

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0]

    async def sleep(s):
        clock[0] += timedelta(seconds=s)

    async def reset():
        seen.setdefault("reset", clock[0])

    async def ok(*a, **k):
        return {"success": True}

    class Stop(Exception):
        pass

    async def snapshot(db, inc, baseline):
        seen["first_read"] = inc.window_start - baseline
        raise Stop
    monkeypatch.setattr(runner, "datetime", Clock)
    monkeypatch.setattr(runner.asyncio, "sleep", sleep)
    monkeypatch.setattr(runner.lab, "reset_all", reset)
    monkeypatch.setattr(runner.lab, "generate_traffic", ok)
    monkeypatch.setattr(runner.lab, "apply_scenario", ok)
    monkeypatch.setattr(runner, "collect_snapshot", snapshot)
    with pytest.raises(Stop):
        await runner.run_scenario("e" * 32, "F05", ["traceiq"], None, None)
    assert seen["first_read"] - seen["reset"] > timedelta(seconds=60)


@pytest.mark.parametrize("failure,expected", [
    (503, "server_error"), (429, "rate_limited"), ("malformed", "malformed_json"), ("timeout", "timeout"),
])
async def test_generation_failures_have_bounded_retries(monkeypatch, failure, expected):
    """Exercise the real Gemini wrapper with a deterministic SDK test double."""
    from asyncio import TimeoutError

    from app.gemini.schemas import InvestigationOut

    calls, delays = [], []

    async def generate_content(**kwargs):
        calls.append(kwargs["model"])
        if failure == "timeout":
            raise TimeoutError
        if failure == "malformed":
            return SimpleNamespace(text="{bad json", usage_metadata=None)
        error = errors.ServerError if failure == 503 else errors.ClientError
        raise error(failure, {"error": {"code": failure, "message": "test double failure"}})

    async def backoff(delay):
        delays.append(delay)

    monkeypatch.setattr(gc.asyncio, "sleep", backoff)
    client = gc.GeminiClient.__new__(gc.GeminiClient)
    client._client = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate_content)))
    client.model, client.timeout, client.max_retries = "test-double", 0.2, 2
    with pytest.raises(gc.GeminiError) as err:
        await client.generate("system", "test prompt", InvestigationOut)
    assert err.value.kind == expected
    assert err.value.usage == (0, 0, 3)
    assert calls == ["test-double"] * 3 and len(delays) == 2
