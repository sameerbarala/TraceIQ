"""Dependency-Aware Evidence Ranking (DER). Deterministic, explainable scoring + diversity-aware greedy selection.
Weights are documented in docs/evidence-ranking.md; every evidence row stores its factor breakdown."""
from __future__ import annotations

from collections import Counter
from datetime import datetime

from app.core.registry import SERVICE_IDS, distance, is_downstream_of

WEIGHTS = {
    "relevance": 0.15,      # relation of evidence's service to the affected service
    "distance": 0.15,       # 1 / (1 + hops) in configured dependency graph
    "time": 0.10,           # proximity to failure onset
    "shared_ids": 0.15,     # shares trace/request ids with failing requests
    "severity": 0.15,       # error > warning > info
    "anomaly": 0.10,        # abnormal metric behaviour vs pre-window baseline
    "propagation": 0.10,    # deepest erroring dependency in call direction = likely origin
    "contradiction": 0.05,  # normal-behaviour evidence retained so hypotheses can be challenged
}
DIVERSITY_PENALTY = 0.05    # applied per already-selected item of the same (type, service)
PER_GROUP_CAP = 5


def _relevance(svc: str | None, affected: str) -> float:
    if svc is None:
        return 0.3
    if svc == affected:
        return 1.0
    if is_downstream_of(svc, affected):
        return 0.8
    if is_downstream_of(affected, svc):
        return 0.5
    return 0.2


def score(cands: list[dict], affected: str, onset: datetime, window_s: float) -> list[dict]:
    failing_ids = {tid for c in cands if c["type"] == "trace" and c["severity"] >= 1 for tid in c["trace_ids"]}
    erroring = {c["service"] for c in cands if c["polarity"] == "abnormal" and c["service"] in SERVICE_IDS}
    # depth = how many other erroring services this one sits beneath (call direction)
    depth = {s: sum(1 for o in erroring if o != s and is_downstream_of(s, o)) for s in erroring}
    max_depth = max(depth.values(), default=0) or 1
    for c in cands:
        svc = c.get("service")
        d = distance(svc, affected) if svc in SERVICE_IDS else None
        ts = c.get("timestamp")
        f = {
            "relevance": _relevance(svc, affected),
            "distance": 1 / (1 + d) if d is not None else 0.2,
            "time": max(0.0, 1 - abs((ts - onset).total_seconds()) / max(window_s, 60)) if ts else 0.5,
            "shared_ids": (len(set(c["trace_ids"]) & failing_ids) / max(1, min(len(c["trace_ids"]), 5))) if c["trace_ids"] else 0.0,
            "severity": c["severity"],
            "anomaly": c.get("anomaly", 1.0 if c["polarity"] == "abnormal" and c["type"] != "metric" else 0.0),
            "propagation": (depth.get(svc, 0) / max_depth) if c["polarity"] == "abnormal" and svc in depth else 0.0,
            "contradiction": 1.0 if c["polarity"] == "normal" else 0.0,
        }
        f["shared_ids"] = min(1.0, f["shared_ids"])
        c["der_factors"] = {k: round(v, 3) for k, v in f.items()}
        c["der_score"] = round(sum(WEIGHTS[k] * v for k, v in f.items()), 4)
    return cands


def select(cands: list[dict], k: int) -> list[dict]:
    """Greedy top-k with a diversity penalty and per-(type,service) cap; keeps ≥1 normal-behaviour item per service
    when available so contradictions are not filtered out."""
    if k <= 0:
        return []
    pool = sorted(cands, key=lambda c: c["der_score"], reverse=True)
    chosen: list[dict] = []
    groups: Counter = Counter()
    # reserve contradiction slots
    seen_normal = set()
    for c in pool:
        if c["polarity"] == "normal" and c["service"] not in seen_normal and len(seen_normal) < min(4, max(1, k // 3)):
            seen_normal.add(c["service"])
            c["der_factors"]["reserved_contradiction"] = True
            chosen.append(c)
            groups[(c["type"], c["service"])] += 1
    # Reserve a small number of service-local errors before repetitive caller observations fill the budget.
    local_services = set()
    for c in pool:
        if len(chosen) >= k or len(local_services) >= 4:
            break
        sample = c.get("content", {}).get("sample", {})
        event = sample.get("event")
        service = c.get("service")
        if (c["type"] == "log" and c["polarity"] == "abnormal" and service in SERVICE_IDS
                and service not in local_services and not sample.get("target")
                and event not in (None, "http_request", "checkout_failed", "upstream_error", "upstream_timeout",
                                  "upstream_unreachable")):
            chosen.append(c)
            groups[(c["type"], service)] += 1
            local_services.add(service)
            c["der_factors"]["reserved_local_error"] = True
    remaining = [c for c in pool if c not in chosen]
    while remaining and len(chosen) < k:
        best = max(remaining, key=lambda c: c["der_score"] - DIVERSITY_PENALTY * groups[(c["type"], c["service"])])
        remaining.remove(best)
        if groups[(best["type"], best["service"])] >= PER_GROUP_CAP:
            continue
        best["der_factors"]["diversity_penalty"] = round(DIVERSITY_PENALTY * groups[(best["type"], best["service"])], 3)
        groups[(best["type"], best["service"])] += 1
        chosen.append(best)
    chosen.sort(key=lambda c: c["der_score"], reverse=True)
    return chosen


def onset_of(cands: list[dict], default: datetime) -> datetime:
    times = [c["timestamp"] for c in cands if c["polarity"] == "abnormal" and c["type"] in ("log", "trace") and c.get("timestamp")]
    return min(times) if times else default
