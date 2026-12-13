"""Turn raw telemetry into evidence candidates (filtering + correlation). Deterministic; no model involved."""
from __future__ import annotations

import re
import statistics
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any

from app.core.registry import CHECKOUT_LATENCY_LIMIT_MS
from app.telemetry.redaction import flag_prompt_injection, redact
from app.telemetry.sources import METRIC_WINDOW_SECONDS

COMPONENT_OF_LOG = {"api-gateway": "api-gateway", "order-service": "order-service", "payment-service": "payment-service"}
_NORM = re.compile(r"[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{16,}|\b\d+(\.\d+)?\b")


def _norm_msg(m: str) -> str:
    return _NORM.sub("#", m or "")[:160]


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def log_candidates(logs: list[dict]) -> list[dict]:
    """Group WARNING/ERROR lines by (service, event, normalised message); keep counts, first/last, ids, a sample."""
    groups: dict[tuple, list[dict]] = defaultdict(list)
    successful: dict[tuple[str, str | None], list[dict]] = defaultdict(list)
    restarts: list[dict] = []
    slow_requests: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for rec in logs:
        svc = rec.get("service")
        lvl = rec.get("level", "INFO")
        if rec.get("event") == "service_started":
            restarts.append(rec)
        if lvl in ("ERROR", "WARNING", "CRITICAL"):
            groups[(svc, lvl, rec.get("event"), _norm_msg(rec.get("message", "")))].append(rec)
        elif rec.get("event") == "http_request" and int(rec.get("status_code") or 0) < 400:
            route = rec.get("path") if rec.get("method") == "POST" else None
            operation = route if route in {"/api/checkout", "/orders", "/payments"} else None
            if operation and (rec.get("duration_ms") or 0) >= CHECKOUT_LATENCY_LIMIT_MS:
                slow_requests[(svc, operation)].append(rec)
            else:
                successful[(svc, operation)].append(rec)
    out = []
    for (svc, lvl, event, _), recs in groups.items():
        sample = {k: v for k, v in recs[-1].items() if k != "_ts"}
        out.append({
            "type": "log", "source": "log_file", "service": svc, "timestamp": recs[0]["_ts"],
            "trace_id": recs[-1].get("trace_id"), "request_id": recs[-1].get("request_id"),
            "severity": 1.0 if lvl in ("ERROR", "CRITICAL") else 0.6, "polarity": "abnormal",
            "trace_ids": sorted({r.get("trace_id") for r in recs if r.get("trace_id")})[:20],
            "summary": f"{svc} {lvl} x{len(recs)}: {sample.get('message', '')[:220]}",
            "content": {"level": lvl, "event": event, "count": len(recs), "first_seen": _iso(recs[0]["_ts"]),
                        "last_seen": _iso(recs[-1]["_ts"]), "sample": sample,
                        "correlation_samples": [
                            {"timestamp": _iso(r["_ts"]), "trace_id": r.get("trace_id"), "request_id": r.get("request_id")}
                            for r in recs[-20:] if r.get("trace_id") or r.get("request_id")
                        ],
                        "error_type": sample.get("error_type"),
                        "possible_prompt_injection": flag_prompt_injection(sample.get("message", ""))},
        })
    for (svc, operation), records in successful.items():
        sample = {k: v for k, v in records[-1].items() if k != "_ts"}
        out.append({"type": "log", "source": "log_file", "service": svc, "timestamp": records[-1]["_ts"],
                    "trace_id": None, "request_id": None, "severity": 0.1, "polarity": "normal", "trace_ids": [],
                    "summary": f"{svc}: {len(records)} successful (<400) {operation or 'other HTTP'} requests in window",
                    "content": {"successful_requests": len(records), "sample": sample if operation else {}}})
    for (svc, operation), records in slow_requests.items():
        sample = {k: v for k, v in records[-1].items() if k != "_ts"}
        out.append({"type": "log", "source": "log_file", "service": svc, "timestamp": records[-1]["_ts"],
                    "trace_id": sample.get("trace_id"), "request_id": sample.get("request_id"),
                    "severity": 0.8, "polarity": "abnormal",
                    "trace_ids": [r["trace_id"] for r in records[-20:] if r.get("trace_id")],
                    "summary": f"{svc}: {len(records)} slow successful POST {operation} requests; "
                               f"latest took {sample['duration_ms']:.0f} ms",
                    "content": {"count": len(records), "sample": sample, "timing": "elapsed_request_time"}})
    for rec in restarts:
        out.append({"type": "log", "source": "log_file", "service": rec.get("service"), "timestamp": rec["_ts"],
                    "trace_id": None, "request_id": None, "severity": 0.5, "polarity": "abnormal", "trace_ids": [],
                    "summary": f"{rec.get('service')} process (re)started at {_iso(rec['_ts'])}",
                    "content": {"event": "service_started"}})
    return out


def _series_stats(values: list[tuple[float, float]], split_ts: float, rolling_seconds: int = 0) -> dict[str, Any]:
    before = [v for t, v in values if t < split_ts]
    during = [v for t, v in values if t >= split_ts + rolling_seconds]
    return {"baseline_mean": statistics.fmean(before) if before else None,
            "window_max": max(during) if during else None, "window_mean": statistics.fmean(during) if during else None,
            "window_min": min(during) if during else None, "points": len(during)}


METRIC_LABEL = {"request_rate": "request rate (req/s)", "error_rate": "HTTP 5xx error ratio",
                "p50_latency_s": "p50 latency (s)", "p95_latency_s": "p95 latency (s)",
                "db_error_rate": "DB errors/s", "db_p95_latency_s": "DB p95 latency (s)",
                "downstream_error_rate": "downstream call errors/s", "up": "scrape target up", "pg_up": "PostgreSQL reachable (exporter)"}


def metric_candidates(metrics: dict[str, list[dict]], window_start: datetime) -> list[dict]:
    split = window_start.timestamp()
    out = []
    for name, series in metrics.items():
        for s in series:
            labels = s["labels"]
            svc = labels.get("service") or labels.get("component")
            if name == "pg_up":
                svc = "postgresql"
            st = _series_stats(s["values"], split, 0 if name in {"up", "pg_up"} else METRIC_WINDOW_SECONDS)
            if st["points"] == 0:
                continue
            anomaly, polarity, severity = 0.0, "normal", 0.2
            if name in ("up", "pg_up"):
                if st["window_min"] is not None and st["window_min"] < 1:
                    anomaly, polarity, severity = 1.0, "abnormal", 1.0
            elif name in ("error_rate",):
                if (st["window_max"] or 0) > 0.05:
                    anomaly, polarity, severity = min(1.0, st["window_max"] * 2), "abnormal", 0.9
            elif name in ("db_error_rate", "downstream_error_rate"):
                if (st["window_max"] or 0) > 0:
                    anomaly, polarity, severity = 1.0, "abnormal", 0.9
            elif name in ("p95_latency_s", "p50_latency_s", "db_p95_latency_s"):
                base = st["baseline_mean"] or 0.05
                ratio = (st["window_max"] or 0) / max(base, 0.01)
                if ratio > 3 and (st["window_max"] or 0) > 0.5:
                    anomaly, polarity, severity = min(1.0, ratio / 20), "abnormal", 0.8
            elif name == "request_rate":
                base = st["baseline_mean"]
                if base and base > 0.05 and (st["window_min"] or 0) < base * 0.2:
                    anomaly, polarity, severity = 0.6, "abnormal", 0.6
            extra = {k: v for k, v in labels.items() if k in ("kind", "target", "job", "instance")}
            fmt = lambda v: "n/a" if v is None else f"{v:.3g}"  # noqa: E731
            out.append({
                "type": "metric", "source": "prometheus", "service": svc, "timestamp": window_start,
                "trace_id": None, "request_id": None, "severity": severity, "polarity": polarity,
                "anomaly": anomaly, "trace_ids": [],
                "summary": f"{svc} {METRIC_LABEL.get(name, name)}{(' ' + str(extra)) if extra else ''}: "
                           f"window max {fmt(st['window_max'])}, min {fmt(st['window_min'])}, "
                           f"pre-window mean {fmt(st['baseline_mean'])}",
                "content": {"metric": name, "labels": labels, **st},
            })
    return out


def _span_timing(span: dict, children: list[dict]) -> tuple[float, float | None, float]:
    """Return parent duration, union of observed child time and estimated time outside child spans."""
    duration = span["duration_ms"]
    start = span.get("start_us")
    if start is None:
        return duration, None, duration
    end = start + duration * 1000
    intervals = []
    for child in children:
        child_start = child.get("start_us")
        if child_start is None:
            continue
        lo, hi = max(start, child_start), min(end, child_start + child["duration_ms"] * 1000)
        if hi > lo:
            intervals.append((lo, hi))
    covered = 0.0
    last_end = start
    for lo, hi in sorted(intervals):
        covered += max(0, hi - max(lo, last_end))
        last_end = max(last_end, hi)
    return duration, covered / 1000, max(0, duration - covered / 1000)


def trace_candidates(traces: list[dict]) -> list[dict]:
    """One candidate per failing/slow trace: the deepest failing span is the most likely failure origin in that trace."""
    out = []
    for t in traces:
        failing = [s for s in t["spans"] if s["error"]]
        ids = {s["span_id"]: s for s in t["spans"]}
        children: dict[str, list[dict]] = defaultdict(list)
        for span in t["spans"]:
            children[span.get("parent_id")].append(span)

        def depth(s):
            visited = set()
            while s.get("parent_id") in ids and s["span_id"] not in visited:
                visited.add(s["span_id"])
                s = ids[s["parent_id"]]
            return len(visited)

        timing = {s["span_id"]: _span_timing(s, children[s["span_id"]]) for s in t["spans"]}
        # A client span is evidence of time spent waiting on a dependency, not local processing.
        local = [s for s in t["spans"] if s.get("span_kind") not in {"client", "producer", "consumer"}]
        origin = (max(failing, key=depth) if failing
                  else max(local, key=lambda s: timing[s["span_id"]][2], default=None))
        if origin is None:
            continue
        path = " → ".join(f"{s['service']}:{s['operation']}{'✗' if s['error'] else ''}" for s in t["spans"][:12])
        timing_rows = [{"service": s["service"], "operation": s["operation"], "span_kind": s.get("span_kind"),
                        "peer": s.get("peer"), "elapsed_ms": round(timing[s["span_id"]][0], 1),
                        "observed_child_ms": (round(timing[s["span_id"]][1], 1) if timing[s["span_id"]][1] is not None else None),
                        "outside_child_spans_ms": round(timing[s["span_id"]][2], 1)}
                       for s in sorted(t["spans"], key=lambda span: span["duration_ms"], reverse=True)[:8]]
        out.append({
            "type": "trace", "source": "jaeger", "service": origin["service"],
            "timestamp": datetime.fromisoformat(t["start"]) if t.get("start") else None,
            "trace_id": t["trace_id"], "request_id": None, "severity": 1.0 if t["error"] else 0.6,
            "polarity": "abnormal", "trace_ids": [t["trace_id"]],
            "summary": f"trace {t['trace_id'][:12]} ({t['duration_ms']:.0f} ms, {'error' if t['error'] else 'slow'}): "
                       f"{'deepest observed failing span' if failing else 'most time outside observed child spans'} "
                       f"{origin['service']}:{origin['operation']} "
                       f"{origin.get('status_description') or ''} {origin['events'][0] if origin['events'] else ''}"[:400],
            "content": {"trace_id": t["trace_id"], "duration_ms": t["duration_ms"], "error": t["error"],
                        "origin_span": origin, "span_timing": timing_rows, "path": path, "services": t["services"], "span_count": t["span_count"]},
        })
    return out


def health_candidates(health: dict[str, dict], at: datetime) -> list[dict]:
    out = []
    for svc, h in health.items():
        if h["status"] == "unknown":
            continue
        abnormal = h["status"] != "healthy"
        out.append({"type": "health", "source": "health_check", "service": svc, "timestamp": at, "trace_id": None,
                    "request_id": None, "severity": 1.0 if abnormal else 0.1, "polarity": "abnormal" if abnormal else "normal",
                    "trace_ids": [], "summary": f"{svc} health check at collection time: {h['status']} "
                                                f"{h.get('http_status', '')} {h.get('detail', '')} {h.get('body', '')}"[:300],
                    "content": h})
    return out


def build_candidates(logs, metrics, traces, health, window_start: datetime) -> list[dict]:
    now = datetime.now(timezone.utc)
    cands = log_candidates(logs) + metric_candidates(metrics, window_start) + trace_candidates(traces) \
        + health_candidates(health, now)
    for c in cands:
        c["summary"] = redact(c["summary"])
        c["content"] = redact(c["content"])
    return cands


def default_window(minutes: int = 15) -> tuple[datetime, datetime]:
    end = datetime.now(timezone.utc)
    return end - timedelta(minutes=minutes), end
