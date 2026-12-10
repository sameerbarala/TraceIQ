"""Independent evidence validation of model hypotheses. Distinguishes *reference validity* (ID exists, belongs to
this run, in window, related component) from *support* — a valid reference does not prove causality."""
from __future__ import annotations

from datetime import datetime, timedelta

from app.core.registry import SERVICE_IDS, distance

SLACK_BEFORE = timedelta(minutes=5)
SLACK_AFTER = timedelta(minutes=15)


def check_reference(code: str, by_code: dict[str, dict], window: tuple[datetime, datetime], component: str) -> tuple[bool, str]:
    e = by_code.get(code.strip().upper())
    if e is None:
        return False, "evidence ID does not exist in this investigation"
    ts = e.get("timestamp")
    if ts and not (window[0] - SLACK_BEFORE <= ts <= window[1] + SLACK_AFTER) and e["type"] not in ("health", "diagnostic"):
        return False, "evidence lies outside the incident time window"
    svc = e.get("service")
    if component in SERVICE_IDS and svc in SERVICE_IDS:
        d = distance(svc, component)
        if d is None or d > 1:
            return False, f"evidence concerns {svc}, which is not {component} or a direct dependency"
    return True, "ok"


def validate(h: dict, evidence: list[dict], window: tuple[datetime, datetime]) -> dict:
    by_code = {e["code"]: e for e in evidence}
    comp = h["suspected_component"]
    sup, con = [], []
    for code in h["supporting_evidence_ids"]:
        ok, note = check_reference(code, by_code, window, comp)
        sup.append({"code": code, "valid": ok, "note": note})
    for code in h["contradictory_evidence_ids"]:
        ok, note = check_reference(code, by_code, window, comp)
        con.append({"code": code, "valid": ok, "note": note})
    valid_sup = [s for s in sup if s["valid"]]
    def related_abnormal(e: dict) -> bool:
        if e["polarity"] != "abnormal":
            return False
        svc = e.get("service")
        if svc in (comp, None):
            return True
        return comp in SERVICE_IDS and svc in SERVICE_IDS and distance(svc, comp) == 1

    abnormal_on_comp = [by_code[s["code"]] for s in valid_sup if related_abnormal(by_code[s["code"]])]
    # significant contradictions the model did not cite: normal health/behaviour evidence for the suspected component
    cited = {c["code"] for c in con} | {s["code"] for s in sup}
    ignored = [e["code"] for e in evidence if e["polarity"] == "normal" and e.get("service") == comp
               and e["type"] in ("health", "diagnostic") and e["code"] not in cited]
    valid_con = [c for c in con if c["valid"]]
    invalid = [x["code"] for x in sup + con if not x["valid"]]
    if comp == "unknown" or h["cause_category"] == "no_fault":
        abnormal_any = [e for e in evidence if e["polarity"] == "abnormal" and e["severity"] >= 0.9]
        status = "contradicted" if abnormal_any else ("supported" if valid_sup else "insufficient_evidence")
    elif not valid_sup:
        status = "insufficient_evidence"
    elif ignored or (len(valid_con) > len(valid_sup)):
        status = "contradicted" if not abnormal_on_comp else "partially_supported"
    elif len(valid_sup) >= 2 and abnormal_on_comp and not invalid:
        status = "supported"
    elif abnormal_on_comp:
        status = "partially_supported"
    else:
        status = "unverified"
    return {"status": status, "supporting": sup, "contradicting": con, "invalid_references": invalid,
            "ignored_contradictions": ignored, "abnormal_support_count": len(abnormal_on_comp),
            "note": "Reference validity is checked independently of the model; it does not prove causality."}
