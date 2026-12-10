"""TEST DOUBLES — never used by the running application. FakeGeminiClient returns caller-supplied structured
output so pipeline behaviour can be tested without the real API. Results from it are NOT model results."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from app.gemini.client import GeminiError, GeminiResult
from app.gemini.schemas import InvestigationOut


class FakeGeminiClient:
    model = "fake-test-double"

    def __init__(self, outputs: list, ) -> None:
        self.outputs = list(outputs)
        self.prompts: list[str] = []

    async def generate(self, system, prompt, schema):
        self.prompts.append(prompt)
        out = self.outputs.pop(0) if len(self.outputs) > 1 else self.outputs[0]
        if isinstance(out, Exception):
            raise out
        parsed = schema.model_validate(out)
        return GeminiResult(parsed, "{}", self.model, 1000, 200, 1, 5.0)


def hypothesis(rank=1, component="postgresql", category="unavailable", sup=("E001",), con=(), check="none", target="postgresql"):
    return {"rank": rank, "suspected_component": component, "cause_category": category,
            "probable_cause": f"{component} {category}", "reasoning_summary": "test double reasoning",
            "supporting_evidence_ids": list(sup), "contradictory_evidence_ids": list(con), "missing_information": [],
            "suggested_check": check, "suggested_check_target": target, "uncertainty": "test", "model_confidence": "medium"}


def output(hyps, more=False, insufficient=False):
    return InvestigationOut.model_validate({"hypotheses": hyps, "investigation_summary": "test double summary",
                                           "overall_uncertainty": "test", "needs_more_evidence": more,
                                           "insufficient_evidence": insufficient}).model_dump(mode="json")


def now():
    return datetime.now(timezone.utc)


def db_outage_telemetry():
    """Telemetry shaped like a PostgreSQL outage (for pipeline tests only)."""
    t = now() - timedelta(minutes=2)
    logs = []
    for i in range(5):
        ts = t + timedelta(seconds=i)
        tid = f"{i:032x}"
        logs += [
            {"timestamp": ts.isoformat(), "service": "payment-service", "level": "ERROR", "event": "db_error",
             "message": "database operation insert_payment failed: ConnectionRefusedError password=hunter2",
             "trace_id": tid, "request_id": f"r{i}", "error_type": "connection_failed", "_ts": ts},
            {"timestamp": ts.isoformat(), "service": "order-service", "level": "ERROR", "event": "checkout_failed",
             "message": "checkout failed: payment service returned 503", "trace_id": tid, "request_id": f"r{i}", "_ts": ts},
            {"timestamp": ts.isoformat(), "service": "api-gateway", "level": "ERROR", "event": "http_request",
             "message": "POST /api/checkout -> 502", "status_code": 502, "trace_id": tid, "request_id": f"r{i}", "_ts": ts},
        ]
    traces = [{"trace_id": f"{i:032x}", "start": t.isoformat(), "duration_ms": 40, "error": True, "span_count": 3,
               "services": ["api-gateway", "order-service", "payment-service"],
               "spans": [{"span_id": "a", "parent_id": None, "service": "api-gateway", "operation": "POST /api/checkout",
                          "start_us": 1, "duration_ms": 40, "error": True, "events": [], "status_description": None},
                         {"span_id": "b", "parent_id": "a", "service": "order-service", "operation": "POST /orders",
                          "start_us": 2, "duration_ms": 30, "error": True, "events": [], "status_description": None},
                         {"span_id": "c", "parent_id": "b", "service": "payment-service", "operation": "db.insert_payment",
                          "start_us": 3, "duration_ms": 5, "error": True, "events": [{"exception.type": "ConnectionRefusedError"}],
                          "status_description": "connection_failed"}]} for i in range(3)]
    ts0 = (now() - timedelta(minutes=12)).timestamp()
    metrics = {"pg_up": [{"labels": {}, "values": [(ts0, 1.0), (now().timestamp() - 60, 0.0)]}],
               "error_rate": [{"labels": {"service": "api-gateway"}, "values": [(ts0, 0.0), (now().timestamp() - 60, 1.0)]}]}
    health = {"api-gateway": {"status": "healthy", "http_status": 200}, "order-service": {"status": "degraded", "http_status": 503},
              "payment-service": {"status": "degraded", "http_status": 503}, "postgresql": {"status": "unknown"}}
    return logs, metrics, traces, health


class StatusOnly:
    def __init__(self, status="ok"):
        self.status = status
        self.latest = None

    def dict(self):
        return {"status": self.status}


def patch_telemetry(monkeypatch, logs, metrics, traces, health, log_status="ok"):
    from app.investigation import diagnostics, engine
    from app.telemetry import sources

    monkeypatch.setattr(sources, "read_logs", lambda *a, **k: (logs, StatusOnly(log_status if not logs else "ok")))

    async def m(*a, **k):
        return metrics, StatusOnly("ok" if metrics else "unavailable")

    async def tr(*a, **k):
        return traces, StatusOnly("ok" if traces else "unavailable")

    async def h(*a, **k):
        return health

    async def tool(name, target):
        if name not in diagnostics.TOOLS:
            return "rejected", {"reason": "not allowlisted"}, 0.0
        return "ok", {"status": "unreachable" if target == "postgresql" else "degraded"}, 1.0
    monkeypatch.setattr(sources, "collect_metrics", m)
    monkeypatch.setattr(sources, "search_traces", tr)
    monkeypatch.setattr(sources, "check_health", h)
    monkeypatch.setattr(engine, "run_tool", tool)


def raise_error(kind):
    return GeminiError(kind, f"simulated {kind}", retryable=False)
