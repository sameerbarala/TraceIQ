"""Check citation existence, relevance and operation-specific support independently of Gemini."""
from __future__ import annotations

import re
from datetime import datetime, timedelta

from app.core.registry import CHECKOUT_LATENCY_LIMIT_MS, distance, is_downstream_of

CURRENT = {"health", "diagnostic"}
MAX_PROPAGATION_GAP = timedelta(seconds=30)
CHECKOUT_PATHS = {"/api/checkout", "/orders", "/payments"}
DEPENDENCIES = {"orders": "order-service", "payment": "payment-service", "postgresql": "postgresql"}


def _in_window(e: dict, window: tuple[datetime, datetime]) -> bool:
    timestamp = e.get("timestamp")
    return timestamp is not None and window[0] <= timestamp <= window[1]


def _operation(e: dict) -> str | None:
    content = e.get("content", {})
    sample = content.get("sample", {})
    span = content.get("origin_span", {})
    event = sample.get("event") or content.get("event")
    text = " ".join(str(part) for part in
                    (sample.get("message", ""), span.get("operation", ""), content.get("path", "")))
    if event in {"checkout_failed", "payment_internal_error", "order_internal_error"}:
        return "checkout"
    if sample.get("path") in CHECKOUT_PATHS and sample.get("method") == "POST":
        return "checkout"
    if re.search(r"\bPOST (?:/api/checkout|/orders|/payments)(?![\w/])|\b(?:insert_payment|create_order)\b", text):
        return "checkout"
    # Gateway dependency logs carry the downstream path, with no method field.
    if event in {"upstream_error", "upstream_timeout"} and str(sample.get("message", "")).endswith(" on /orders"):
        return "checkout"
    return None


def _observations(e: dict) -> list[tuple[datetime, str | None, str | None]]:
    content = e.get("content", {})
    observations = []
    for row in content.get("correlation_samples", []):
        observations.append((datetime.fromisoformat(row["timestamp"]), row.get("trace_id"), row.get("request_id")))
    if not observations:
        sample = content.get("sample", {})
        timestamp = datetime.fromisoformat(sample["timestamp"]) if sample.get("timestamp") else e.get("timestamp")
        if timestamp:
            observations.append((timestamp, e.get("trace_id"), e.get("request_id")))
    return observations


def _correlated(caller: dict, origin: dict, window: tuple[datetime, datetime]) -> bool:
    operation = _operation(caller)
    if operation is None or operation != _operation(origin):
        return False
    for ta, trace_a, request_a in _observations(caller):
        for tb, trace_b, request_b in _observations(origin):
            if (window[0] <= ta <= window[1] and window[0] <= tb <= window[1]
                    and abs(ta - tb) <= MAX_PROPAGATION_GAP
                    and ((trace_a and trace_a == trace_b) or (request_a and request_a == request_b))):
                return True
    return False


def _targets_component(e: dict, component: str) -> bool:
    content = e.get("content", {})
    sample = content.get("sample", {})
    target = sample.get("target") or content.get("labels", {}).get("target")
    operation = content.get("origin_span", {}).get("operation") or ""
    if target is None and (sample.get("event") == "db_error" or operation.startswith("db.")):
        target = "postgresql"
    return DEPENDENCIES.get(target, target) == component


def _reference(code: str, evidence: dict | None, origin: list[dict], window: tuple[datetime, datetime],
               component: str) -> dict:
    if evidence is None:
        return {"code": code, "valid": False, "classification": "missing",
                "note": "Evidence ID does not exist in this investigation."}
    current = evidence["type"] in CURRENT
    service = evidence.get("service")
    if not current and evidence.get("timestamp") and not _in_window(evidence, window):
        kind, note = "relevance_review", "Evidence lies outside the selected incident window."
    elif component == "unknown" or service == component:
        kind = "current_observation" if current else "direct"
        note = ("Current diagnostic observation, collected separately from incident telemetry." if current
                else "Direct incident evidence from the suspected component.")
    elif (service and is_downstream_of(component, service) and evidence["polarity"] == "abnormal"
          and _in_window(evidence, window) and not current):
        matching = next((item for item in origin if _correlated(evidence, item, window)), None)
        if matching:
            kind, note = "indirect_propagation", f"Correlated caller symptom linked to {matching['code']}."
        elif distance(service, component) == 1 and _targets_component(evidence, component):
            kind, note = "indirect_propagation", "Caller directly observed a failure contacting the suspected dependency."
        else:
            kind, note = "relevance_review", "A dependency path exists, but the operation, timing or identifiers do not substantiate propagation."
    else:
        kind, note = "relevance_review", "Evidence exists, but its relevance to this component needs review."
    return {"code": code, "valid": kind != "relevance_review", "classification": kind, "note": note}


def _contradicts(e: dict, category: str, window: tuple[datetime, datetime]) -> bool:
    if e["polarity"] != "normal" or not _in_window(e, window):
        return False
    content = e.get("content", {})
    metric = content.get("metric")
    if category == "unavailable":
        if e["type"] == "health":
            return True
        if e["type"] == "diagnostic":
            return content.get("tool") in {"check_service_health", "check_database_availability"}
        # HTTP scrape reachability alone cannot establish application health.
        return metric == "pg_up" and content.get("window_min") == 1
    sample = content.get("sample", {})
    status = sample.get("status_code")
    if _operation(e) != "checkout" or not isinstance(status, int) or not 200 <= status < 300:
        return False
    if category == "application_error":
        return True
    if category == "latency":
        duration = sample.get("duration_ms")
        return isinstance(duration, (float, int)) and 0 <= duration < CHECKOUT_LATENCY_LIMIT_MS
    # These two business operations exercise their application DB identity, queries and pool.
    return (category in {"authentication_failure", "connection_configuration", "resource_exhaustion"}
            and sample.get("path") in {"/orders", "/payments"})


def validate(h: dict, evidence: list[dict], window: tuple[datetime, datetime]) -> dict:
    by_code = {e["code"]: e for e in evidence}
    component, category = h["suspected_component"], h["cause_category"]
    origin = [e for e in evidence if e.get("service") == component and e["type"] not in CURRENT
              and e["polarity"] == "abnormal" and _in_window(e, window)]
    support = [_reference(code, by_code.get(code.strip().upper()), origin, window, component)
               for code in h["supporting_evidence_ids"]]
    contradicting = []
    for code in h["contradictory_evidence_ids"]:
        e = by_code.get(code.strip().upper())
        ref = _reference(code, e, origin, window, component)
        if ref["valid"] and (e.get("service") != component or not _contradicts(e, category, window)):
            ref["classification"] = "not_a_contradiction"
            ref["note"] = "This observation does not contradict the same operation and time window."
        contradicting.append(ref)

    acknowledged = {r["code"].strip().upper() for r in contradicting if r["valid"]}
    ignored = [e["code"] for e in evidence if e.get("service") == component and e["code"] not in acknowledged
               and _contradicts(e, category, window)]
    abnormal = {r["code"].strip().upper() for r in support if r["valid"]
                and r["classification"] != "current_observation"
                and by_code[r["code"].strip().upper()]["polarity"] == "abnormal"}
    direct = abnormal.intersection(e["code"] for e in origin)
    invalid = [r for r in support + contradicting if not r["valid"]]
    genuine_contradictions = ignored or any(
        r["valid"] and r["classification"] != "not_a_contradiction" for r in contradicting)
    valid_sup = any(r["valid"] for r in support)
    if category == "no_fault":
        severe = any(e["polarity"] == "abnormal" and e["severity"] >= 0.9 and _in_window(e, window)
                     for e in evidence if e["type"] not in CURRENT)
        status = "contradicted" if severe else ("supported" if valid_sup and not invalid else "insufficient_evidence")
    elif not valid_sup:
        status = "insufficient_evidence"
    elif genuine_contradictions:
        status = "partially_supported" if abnormal else "contradicted"
    elif component != "unknown" and direct and len(abnormal) >= 2 and not invalid:
        status = "supported"
    elif abnormal:
        status = "partially_supported"
    else:
        status = "unverified"
    return {"status": status, "supporting": support, "contradicting": contradicting,
            "invalid_references": [r["code"] for r in invalid],
            "missing_references": [r["code"] for r in invalid if r["classification"] == "missing"],
            "relevance_review_references": [r["code"] for r in invalid if r["classification"] == "relevance_review"],
            "ignored_contradictions": ignored, "abnormal_support_count": len(abnormal),
            "note": "Evidence is checked independently of model confidence. Correlated caller symptoms corroborate propagation."}
