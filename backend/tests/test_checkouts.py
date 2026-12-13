"""Checkout results are derived from log records (synthetic records here, test only)."""
from app.api.system import summarize_checkouts


def rec(trace, service, event, message, sec, level="INFO", **kw):
    return {"trace_id": trace, "service": service, "event": event, "message": message, "level": level,
            "timestamp": f"2026-01-01T00:00:{sec:02d}+00:00", **kw}


def gateway(trace, sec, code):
    return rec(trace, "api-gateway", "http_request", "POST /api/checkout", sec, path="/api/checkout", status_code=code, duration_ms=12.0)


def test_results_and_reasons():
    rows = summarize_checkouts([
        rec("a", "payment-service", "payment_processed", "payment authorized", 1), gateway("a", 2, 200),
        rec("b", "payment-service", "payment_processed", "payment declined", 3),
        rec("b", "order-service", "checkout_failed", "checkout failed for order x: card declined", 4, "ERROR"), gateway("b", 5, 200),
        rec("c", "payment-service", "payment_internal_error", "payment processor internal error", 6, "ERROR"),
        rec("c", "api-gateway", "checkout_failed", "checkout failed with status 502", 7, "ERROR"), gateway("c", 8, 502),
        rec("d", "api-gateway", "http_request", "GET /api/products", 9, path="/api/products", status_code=200),
        gateway("e", 10, 200)], 10)
    assert [(r["trace_id"], r["result"]) for r in rows] == [("e", "unknown"), ("c", "failed"), ("b", "declined"), ("a", "paid")]
    assert rows[1]["service"] == "payment-service" and "internal error" in rows[1]["reason"]
    assert rows[2]["reason"] == "card declined" and rows[3]["reason"] is None


def test_requires_sign_in(anon):
    assert anon.get("/api/telemetry/checkouts").status_code == 401


def test_missing_logs_are_reported(engineer):
    body = engineer.get("/api/telemetry/checkouts").json()
    assert body["items"] == [] and body["source"]["status"] == "unavailable"
