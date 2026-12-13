import asyncio
from datetime import timedelta

import pytest

from app.core.db import SessionLocal
from app.evidence import der
from app.evidence.candidates import build_candidates
from app.evidence.validation import validate
from app.investigation import worker
from app.investigation.diagnostics import run_tool
from app.models import Evidence, Hypothesis, Incident, InvestigationRun
from app.telemetry.redaction import redact, redact_text
from tests import fakes


def create_incident(client):
    r = client.post("/api/incidents", json={"title": "Checkout failing", "description": "Customers cannot pay",
                                            "affected_service": "api-gateway", "severity": "sev2", "relative_minutes": 15})
    assert r.status_code == 201, r.text
    return r.json()


def start(client, inc_id):
    r = client.post(f"/api/incidents/{inc_id}/investigate")
    assert r.status_code == 202, r.text
    return r.json()["id"]


def run_worker(run_id, llm):
    asyncio.run(worker.process(run_id, llm))


# ------------------------------------------------------------------ unit: redaction / DER / validation
def test_redaction_removes_secrets_keeps_ids():
    text = "conn postgresql://shopiq:s3cret@db/x api_key=" + "AIza" + "SyA1234567890123456789012345678901" + " Authorization: Bearer abc.def.ghi1234"
    out = redact_text(text)
    assert "s3cret" not in out and "AIza" not in out and "abc.def" not in out
    doc = redact({"password": "x", "trace_id": "1234567890123456789", "nested": {"token": "y"}})
    assert doc["password"] == "[REDACTED]" and doc["trace_id"] == "1234567890123456789" and doc["nested"]["token"] == "[REDACTED]"


def test_der_prefers_deepest_failing_dependency_and_keeps_contradictions():
    logs, metrics, traces, health = fakes.db_outage_telemetry()
    logs.append({"timestamp": fakes.now().isoformat(), "service": "api-gateway", "level": "INFO", "event": "http_request",
                 "status_code": 200, "message": "GET /api/products -> 200", "_ts": fakes.now()})
    c = build_candidates(logs, metrics, traces, health, fakes.now())
    scored = der.score(c, "api-gateway", der.onset_of(c, fakes.now()), 900)
    pay = next(x for x in scored if x["type"] == "log" and x["service"] == "payment-service")
    gw = next(x for x in scored if x["type"] == "log" and x["service"] == "api-gateway" and x["polarity"] == "abnormal")
    assert pay["der_factors"]["propagation"] > gw["der_factors"]["propagation"]
    assert all("hunter2" not in str(x["content"]) for x in scored)
    sel = der.select(scored, 10)
    assert any(x["polarity"] == "normal" for x in sel), "normal-behaviour evidence must be preserved"
    assert abs(sum(der.WEIGHTS.values()) + der.DIVERSITY_PENALTY - 1.0) < 1e-9  # documented weight budget


def test_validation_flags_invalid_and_missing_references():
    ev = [{"code": "E001", "type": "log", "service": "payment-service", "timestamp": fakes.now(), "polarity": "abnormal", "severity": 1,
           "content": {"sample": {"event": "db_error"}}},
          {"code": "E002", "type": "health", "service": "postgresql", "timestamp": fakes.now(), "polarity": "normal", "severity": 0.1}]
    w = (fakes.now() - __import__("datetime").timedelta(minutes=10), fakes.now())
    h = fakes.hypothesis(sup=["E001", "E999"])
    v = validate(h, ev, w)
    assert "E999" in v["invalid_references"]
    assert "E002" in v["ignored_contradictions"]  # healthy DB evidence not acknowledged
    assert v["status"] in ("partially_supported", "contradicted")
    v2 = validate(fakes.hypothesis(sup=["E404"]), ev, w)
    assert v2["status"] == "insufficient_evidence"


def test_diagnostic_allowlist_rejects_unknown_tools_and_targets():
    assert asyncio.run(run_tool("rm -rf /", "postgresql"))[0] == "rejected"
    assert asyncio.run(run_tool("check_database_availability", "api-gateway"))[0] == "rejected"


def test_gemini_schema_rejects_unknown_tool():
    from pydantic import ValidationError
    from app.gemini.schemas import InvestigationOut
    bad = fakes.output([fakes.hypothesis()])
    bad["hypotheses"][0]["suggested_check"] = "run_shell"
    with pytest.raises(ValidationError):
        InvestigationOut.model_validate(bad)


# ------------------------------------------------------------------ pipeline with labelled test double
def test_full_investigation_review_recovery_flow(engineer, admin, monkeypatch, client_factory):
    from tests.conftest import login
    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    assert engineer.post(f"/api/incidents/{inc['id']}/investigate").status_code == 409  # duplicate
    llm = fakes.FakeGeminiClient([fakes.output([fakes.hypothesis(sup=["E001", "E002", "E003"]),
                                                fakes.hypothesis(2, "payment-service", "application_error", sup=["E001"])])])
    run_worker(run_id, llm)
    assert "<evidence>" in llm.prompts[0] and "hunter2" not in llm.prompts[0]
    for banned in ("F01", "ground", "scenario"):
        assert banned not in llm.prompts[0]
    res = engineer.get(f"/api/investigations/{run_id}").json()
    assert res["run"]["status"] == "completed" and res["run"]["model"] == "fake-test-double"
    assert res["hypotheses"][0]["component"] == "postgresql"
    assert res["evidence"] and res["diagnostics"]
    assert engineer.get(f"/api/evidence/{res['evidence'][0]['id']}").status_code == 200
    detail = engineer.get(f"/api/incidents/{inc['id']}").json()
    assert detail["incident"]["status"] == "awaiting_review"

    viewer = client_factory()
    viewer.post("/api/auth/register", json={"email": "viewer1@example.org", "display_name": "V", "password": "ViewerPass123"})
    viewer.headers["x-csrf-token"] = viewer.get("/api/auth/me").json()["csrf_token"]
    assert viewer.post(f"/api/incidents/{inc['id']}/review", json={"decision": "confirm"}).status_code == 403

    # recovery cannot be approved before confirmation (no recovery action exists) and cannot be performed unapproved
    r = engineer.post(f"/api/incidents/{inc['id']}/review", json={"decision": "confirm", "hypothesis_id": res["hypotheses"][0]["id"]})
    assert r.status_code == 200, r.text
    rid = r.json()["recovery_action_id"]
    ra = engineer.get(f"/api/recovery/{rid}").json()
    assert engineer.post(f"/api/recovery/{rid}/perform").status_code == 403          # bypass attempt
    assert engineer.post(f"/api/recovery/{rid}/verify").status_code == 409           # bypass attempt
    assert engineer.post(f"/api/recovery/{rid}/approve", json={"recommendation_hash": "0" * 64}).status_code == 409
    assert viewer.post(f"/api/recovery/{rid}/approve", json={"recommendation_hash": ra["recommendation_hash"]}).status_code == 403
    ok = engineer.post(f"/api/recovery/{rid}/reject", json={"recommendation_hash": ra["recommendation_hash"], "comment": "not now"})
    assert ok.status_code == 200 and ok.json()["status"] == "blocked"
    assert engineer.post(f"/api/recovery/{rid}/perform").status_code == 403          # blocked never executes
    assert engineer.post(f"/api/recovery/{rid}/approve", json={"recommendation_hash": ra["recommendation_hash"]}).status_code == 409
    assert engineer.get(f"/api/incidents/{inc['id']}").json()["incident"]["status"] == "recovery_blocked"
    rep = engineer.get(f"/api/reports/{inc['id']}").json()
    assert rep["content"]["recovery_actions"][0]["status"] == "blocked" and rep["content"]["reviews"][0]["decision"] == "confirm"
    exp = engineer.get(f"/api/reports/{inc['id']}/export")
    assert exp.status_code == 200 and "attachment" in exp.headers["content-disposition"]


def test_missing_gemini_key_is_inconclusive_not_fabricated(engineer, monkeypatch):
    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    run_worker(run_id, None)  # real client factory -> GEMINI_API_KEY empty
    st = engineer.get(f"/api/investigations/{run_id}/status").json()
    assert st["status"] == "inconclusive" and "missing_key" in st["error"]
    with SessionLocal() as db:
        assert db.query(Hypothesis).filter_by(run_id=run_id).count() == 0


@pytest.mark.parametrize("kind", ["rate_limited", "timeout", "schema_validation", "auth"])
def test_gemini_failures_reported(engineer, monkeypatch, kind):
    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    run_worker(run_id, fakes.FakeGeminiClient([fakes.raise_error(kind)]))
    st = engineer.get(f"/api/investigations/{run_id}/status").json()
    assert st["status"] == "inconclusive" and kind in st["error"]
    assert engineer.post(f"/api/investigations/{run_id}/retry").status_code == 202


def test_missing_telemetry_is_reported(engineer, monkeypatch):
    fakes.patch_telemetry(monkeypatch, [], {}, [], {"api-gateway": {"status": "healthy"}}, log_status="unavailable")
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    llm = fakes.FakeGeminiClient([fakes.output([fakes.hypothesis(component="unknown", category="other", sup=[])], insufficient=True)])
    run_worker(run_id, llm)
    st = engineer.get(f"/api/investigations/{run_id}/status").json()
    assert st["status"] == "inconclusive"
    assert st["source_status"]["metrics"]["status"] == "unavailable"
    assert st["source_status"]["traces"]["status"] == "unavailable"


def test_invalid_evidence_ids_are_marked(engineer, monkeypatch):
    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    run_worker(run_id, fakes.FakeGeminiClient([fakes.output([fakes.hypothesis(sup=["E900", "X1"])])]))
    h = engineer.get(f"/api/investigations/{run_id}").json()["hypotheses"][0]
    assert h["validation_status"] == "insufficient_evidence"
    assert all(not link["valid"] for link in h["links"])


def test_additional_round_and_token_budget(engineer, monkeypatch):
    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    first = fakes.output([fakes.hypothesis(sup=["E001"], check="check_database_availability")], more=True)
    second = fakes.output([fakes.hypothesis(sup=["E001", "E002"])])
    llm = fakes.FakeGeminiClient([first, second])
    run_worker(run_id, llm)
    st = engineer.get(f"/api/investigations/{run_id}/status").json()
    assert st["status"] == "completed", st["error"]
    assert st["rounds"] == 2 and st["api_calls"] == 2 and len(llm.prompts) == 2
    assert "<previous_hypotheses>" in llm.prompts[1]


def test_cancellation_and_restart_reconciliation(engineer):
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    r = engineer.post(f"/api/investigations/{run_id}/cancel")
    assert r.json()["status"] == "cancelled"
    assert engineer.post(f"/api/investigations/{run_id}/cancel").status_code == 409
    run2 = start(engineer, inc["id"])
    with SessionLocal() as db:
        db.get(InvestigationRun, run2).status = "running"
        db.commit()
    assert worker.reconcile_interrupted() >= 1
    st = engineer.get(f"/api/investigations/{run2}/status").json()
    assert st["status"] == "failed" and "interrupted" in st["error"]


def test_reject_triggers_bounded_reinvestigation(engineer, monkeypatch):
    fakes.patch_telemetry(monkeypatch, *fakes.db_outage_telemetry())
    inc = create_incident(engineer)
    run_id = start(engineer, inc["id"])
    run_worker(run_id, fakes.FakeGeminiClient([fakes.output([fakes.hypothesis(sup=["E001", "E002"])])]))
    r = engineer.post(f"/api/incidents/{inc['id']}/review", json={"decision": "reject", "comment": "DB is fine", "reinvestigate": True})
    assert r.status_code == 200 and r.json()["run_id"]
    with SessionLocal() as db:
        new = db.get(InvestigationRun, r.json()["run_id"])
        assert new.reinvestigation_context["engineer_decision"] == "reject" and new.version == 2


def test_viewer_cannot_create_or_investigate(client_factory):
    c = client_factory()
    c.post("/api/auth/register", json={"email": "viewer2@example.org", "display_name": "V", "password": "ViewerPass123"})
    c.headers["x-csrf-token"] = c.get("/api/auth/me").json()["csrf_token"]
    assert c.post("/api/incidents", json={"title": "x x", "description": "y y y", "affected_service": "api-gateway",
                                          "severity": "sev3", "relative_minutes": 5}).status_code == 403
    assert c.get("/api/incidents").status_code == 200
    assert c.post("/api/evaluation/run", json={}).status_code == 403


def test_traceiq_has_no_fault_injection_endpoints(admin):
    """Breaks are started only from the Terminal (fault-lab/scripts/fault.sh); not even an admin can inject from TraceIQ."""
    for path in ("/api/lab/inject", "/api/lab/reset", "/api/lab/traffic"):
        assert admin.post(path, json={"scenario_id": "F05"}).status_code in (404, 405)


def test_scoring_against_ground_truth():
    from app.evaluation.scoring import matches, score_run, label
    assert matches({"component": "postgresql", "category": "unavailable"}, label("F01"))
    assert matches({"component": "postgresql", "category": "authentication_failure"}, label("F03"))
    assert not matches({"component": "api-gateway", "category": "unavailable"}, label("F01"))
    s = score_run("F01", [{"rank": 1, "component": "api-gateway", "category": "unavailable"},
                          {"rank": 2, "component": "postgresql", "category": "unavailable"}],
                  [{"relation": "supporting", "valid": True, "evidence_id": "a"},
                   {"relation": "supporting", "valid": False, "evidence_id": None}],
                  {"a": {"service": "payment-service", "polarity": "abnormal"}})
    assert s == {"top1_correct": False, "top3_correct": True, "evidence_refs_total": 2, "evidence_refs_valid": 1,
                 "evidence_relevant": 1}


def test_checkout_evidence_needs_same_operation_identifiers_and_time():
    at = fakes.now()
    window = (at - timedelta(minutes=5), at + timedelta(seconds=5))
    payment = {"code": "E004", "type": "log", "service": "payment-service", "timestamp": at, "trace_id": "abc",
               "request_id": "checkout-1", "polarity": "abnormal", "severity": 1,
               "content": {"sample": {"event": "payment_internal_error"}}}
    gateway = {**payment, "code": "E001", "service": "api-gateway", "timestamp": at + timedelta(milliseconds=50),
               "content": {"sample": {"event": "http_request", "method": "POST", "path": "/api/checkout"}}}
    health = {"code": "E035", "type": "health", "service": "payment-service", "timestamp": at,
              "polarity": "normal", "severity": 0.1, "content": {"http_status": 200}}
    h = fakes.hypothesis(component="payment-service", category="application_error", sup=["E001", "e004"], con=["E035"])
    result = validate(h, [gateway, payment, health], window)
    assert result["status"] == "supported"
    assert [r["classification"] for r in result["supporting"]] == ["indirect_propagation", "direct"]
    assert result["contradicting"][0]["classification"] == "not_a_contradiction"
    assert not result["ignored_contradictions"]
    assert not validate({**h, "contradictory_evidence_ids": []}, [gateway, payment, health], window)["ignored_contradictions"]
    for unrelated in (
        {**gateway, "trace_id": "different", "request_id": "different"},
        {**gateway, "content": {"sample": {"event": "http_request", "method": "GET", "path": "/api/products"}}},
        {**gateway, "timestamp": at - timedelta(minutes=2)},
        {**gateway, "timestamp": window[1] + timedelta(seconds=1)},
    ):
        result = validate({**h, "supporting_evidence_ids": ["E001", "E004", "E999"]}, [unrelated, payment, health], window)
        assert result["status"] == "partially_supported"
        assert result["relevance_review_references"] == ["E001"]
        assert result["missing_references"] == ["E999"]


@pytest.mark.parametrize("category", ["authentication_failure", "latency", "resource_exhaustion"])
def test_database_probe_does_not_clear_operation_specific_failures(category):
    at = fakes.now()
    window = (at - timedelta(minutes=1), at + timedelta(seconds=1))
    failure = {"code": "E001", "type": "metric", "service": "postgresql", "timestamp": at,
               "polarity": "abnormal", "severity": 1, "content": {}}
    probe = {**failure, "code": "E002", "type": "diagnostic", "polarity": "normal",
             "content": {"tool": "check_database_availability", "result": {"status": "reachable"}}}
    h = fakes.hypothesis(category=category, sup=["E001"], con=["E002"])
    assert validate(h, [failure, probe], window)["contradicting"][0]["classification"] == "not_a_contradiction"
    assert validate({**h, "cause_category": "unavailable"}, [failure, probe], window)["contradicting"][0]["classification"] == "current_observation"
    probe["timestamp"] = window[1] + timedelta(seconds=1)
    assert validate({**h, "cause_category": "unavailable"}, [failure, probe], window)["contradicting"][0]["classification"] == "not_a_contradiction"


def test_matching_success_is_a_contradiction_even_when_mislabelled_as_support():
    at = fakes.now()
    window = (at - timedelta(minutes=1), at + timedelta(seconds=1))
    failure = {"code": "E001", "type": "log", "service": "payment-service", "timestamp": at,
               "polarity": "abnormal", "severity": 1}
    success = {**failure, "code": "E002", "polarity": "normal",
               "content": {"sample": {"event": "http_request", "method": "POST", "path": "/payments",
                                      "status_code": 200, "duration_ms": 80}}}
    for category in ("application_error", "latency", "authentication_failure", "resource_exhaustion"):
        h = fakes.hypothesis(component="payment-service", category=category, sup=["E001", "E002"])
        assert validate(h, [failure, success], window)["ignored_contradictions"] == ["E002"]


def test_trace_distinguishes_dependency_wait_from_time_outside_child_spans():
    from app.evidence.candidates import trace_candidates

    trace = {"trace_id": "test", "start": fakes.now().isoformat(), "duration_ms": 3100, "error": False,
             "span_count": 3, "services": ["api-gateway", "payment-service"]}
    spans = [
        ("gateway", None, "api-gateway", "server", 100_000, 3100),
        ("request", "gateway", "api-gateway", "client", 150_000, 3000),
        ("payment", "request", "payment-service", "server", 155_000, 2900),
    ]
    trace["spans"] = [{"span_id": key, "parent_id": parent, "service": service, "span_kind": kind,
                       "start_us": start_us, "duration_ms": duration, "operation": "checkout",
                       "error": False, "events": []} for key, parent, service, kind, start_us, duration in spans]
    evidence = trace_candidates([trace])[0]
    assert evidence["service"] == "payment-service"
    gateway = evidence["content"]["span_timing"][0]
    assert gateway["observed_child_ms"] == 3000
    assert gateway["outside_child_spans_ms"] == 100


def test_rolling_metric_cannot_pull_failure_into_the_selected_window():
    from app.evidence.candidates import metric_candidates

    start = fakes.now()
    ts = start.timestamp()
    candidates = metric_candidates({"error_rate": [{"labels": {"service": "api-gateway"},
        "values": [(ts - 1, 1.0), (ts + 10, 1.0), (ts + 26, 0.0)]}]}, start)
    assert candidates[0]["polarity"] == "normal"
    assert candidates[0]["content"]["window_max"] == 0
