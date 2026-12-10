"""Scoring against ground truth. This is the ONLY backend module (besides the lab) that reads ground truth."""
from __future__ import annotations

import json
from functools import lru_cache

from app.core.config import get_settings
from app.core.registry import distance


@lru_cache
def ground_truth() -> dict:
    with open(get_settings().ground_truth_file) as fh:
        return json.load(fh)


def label(sid: str) -> dict:
    return ground_truth()["labels"][sid]


def matches(pred: dict, lab: dict) -> bool:
    comps = {lab["component"], *lab.get("accept_components", [])}
    if lab["category"] == "no_fault":
        return pred["category"] == "no_fault" or pred["component"] in ("unknown", "none")
    return pred["component"] in comps and pred["category"] == lab["category"]


def score_run(sid: str, hyps: list[dict], links: list[dict], evidence: dict[str, dict]) -> dict:
    """hyps: [{rank, component, category}], links: [{cited_code, relation, valid, evidence_id}]"""
    lab = label(sid)
    ranked = sorted(hyps, key=lambda h: h["rank"])
    top1 = bool(ranked) and matches(ranked[0], lab)
    top3 = any(matches(h, lab) for h in ranked[:3])
    sup = [link for link in links if link["relation"] == "supporting"]
    valid = [link for link in sup if link["valid"]]
    comps = {lab["component"], *lab.get("accept_components", [])}
    # Relevance rubric (deterministic): a valid supporting reference is relevant if the evidence is abnormal and
    # concerns a ground-truth component or a direct neighbour of it.
    relevant = 0
    for link in valid:
        e = evidence.get(link["evidence_id"])
        if not e or e["polarity"] != "abnormal":
            continue
        svc = e.get("service")
        if svc in comps or any(svc and c in ("api-gateway", "order-service", "payment-service", "postgresql")
                               and distance(svc, c) == 1 for c in comps):
            relevant += 1
    return {"top1_correct": top1, "top3_correct": top3, "evidence_refs_total": len(sup),
            "evidence_refs_valid": len(valid), "evidence_relevant": relevant}
