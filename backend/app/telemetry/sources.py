"""Read-only telemetry collectors. Each returns (items, SourceStatus). Absence of data is reported, never
interpreted as health."""
from __future__ import annotations

import glob
import json
import os
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any

import httpx

from app.core.config import get_settings

LOG_SERVICES = {"api-gateway", "order-service", "payment-service"}
MAX_LOG_BYTES_PER_FILE = 4_000_000


@dataclass
class SourceStatus:
    name: str
    status: str  # ok|empty|unavailable|stale|error
    detail: str = ""
    items: int = 0
    latest: str | None = None
    duration_ms: float = 0
    extra: dict = field(default_factory=dict)

    def dict(self) -> dict:
        return asdict(self)


def _parse_ts(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


# ---------------------------------------------------------------- logs
def read_logs(start: datetime, end: datetime, services: set[str] | None = None, levels: set[str] | None = None,
              search: str | None = None, trace_id: str | None = None, request_id: str | None = None,
              limit: int = 2000) -> tuple[list[dict], SourceStatus]:
    t0 = time.perf_counter()
    log_dir = get_settings().shopiq_log_dir
    if not os.path.isdir(log_dir):
        return [], SourceStatus("logs", "unavailable", f"log directory not mounted: {log_dir}")
    files = sorted(glob.glob(os.path.join(log_dir, "*.log*")))
    if not files:
        return [], SourceStatus("logs", "unavailable", "no log files present")
    out: list[dict] = []
    latest: datetime | None = None
    bad = 0
    for path in files:
        svc = os.path.basename(path).split(".log")[0]
        if services and svc not in services:
            continue
        try:
            size = os.path.getsize(path)
            with open(path, "rb") as fh:
                if size > MAX_LOG_BYTES_PER_FILE:
                    fh.seek(size - MAX_LOG_BYTES_PER_FILE)
                    fh.readline()
                for raw in fh:
                    try:
                        rec = json.loads(raw)
                    except (json.JSONDecodeError, UnicodeDecodeError):
                        bad += 1
                        continue
                    ts = _parse_ts(rec.get("timestamp"))
                    if ts is None:
                        continue
                    if latest is None or ts > latest:
                        latest = ts
                    if not (start <= ts <= end):
                        continue
                    if levels and rec.get("level") not in levels:
                        continue
                    if trace_id and rec.get("trace_id") != trace_id:
                        continue
                    if request_id and rec.get("request_id") != request_id:
                        continue
                    if search and search.lower() not in json.dumps(rec).lower():
                        continue
                    rec["_ts"] = ts
                    out.append(rec)
        except OSError as exc:
            return [], SourceStatus("logs", "error", f"cannot read {os.path.basename(path)}: {exc}")
    out.sort(key=lambda r: r["_ts"])
    if len(out) > limit:
        out = out[-limit:]
    status = "ok" if out else "empty"
    detail = f"{len(out)} records" + (f", {bad} unparseable lines skipped" if bad else "")
    return out, SourceStatus("logs", status, detail, len(out), latest.isoformat() if latest else None,
                             round((time.perf_counter() - t0) * 1000, 1))


# ---------------------------------------------------------------- prometheus
async def prom_query(client: httpx.AsyncClient, query: str, at: datetime | None = None) -> list[dict]:
    params = {"query": query}
    if at:
        params["time"] = f"{at.timestamp():.3f}"
    r = await client.get(f"{get_settings().prometheus_url}/api/v1/query", params=params)
    r.raise_for_status()
    body = r.json()
    if body.get("status") != "success":
        raise RuntimeError(body.get("error", "prometheus error"))
    return body["data"]["result"]


async def prom_range(client: httpx.AsyncClient, query: str, start: datetime, end: datetime, step: int) -> list[dict]:
    r = await client.get(f"{get_settings().prometheus_url}/api/v1/query_range", params={
        "query": query, "start": f"{start.timestamp():.3f}", "end": f"{end.timestamp():.3f}", "step": f"{step}s"})
    r.raise_for_status()
    body = r.json()
    if body.get("status") != "success":
        raise RuntimeError(body.get("error", "prometheus error"))
    return body["data"]["result"]


# Instrumented ShopIQ metrics (see shopiq/common/shopiq_common.py). `service` label = component id.
METRIC_WINDOW_SECONDS = 25
_REQUEST_RATE = f'sum by (service) (rate(shopiq_http_requests_total[{METRIC_WINDOW_SECONDS}s]))'
_FAILURE_RATE = f'sum by (service) (rate(shopiq_http_requests_total{{status=~"5.."}}[{METRIC_WINDOW_SECONDS}s]))'
METRIC_QUERIES: dict[str, str] = {
    "request_rate": _REQUEST_RATE,
    "error_rate": (f'(({_FAILURE_RATE} or on(service) (0 * {_REQUEST_RATE})) / {_REQUEST_RATE})'
                   f' and on(service) ({_REQUEST_RATE} > 0)'),
    "p50_latency_s": 'histogram_quantile(0.5, sum by (service, le) (rate(shopiq_http_request_duration_seconds_bucket[25s])))',
    "p95_latency_s": 'histogram_quantile(0.95, sum by (service, le) (rate(shopiq_http_request_duration_seconds_bucket[25s])))',
    "db_error_rate": 'sum by (service, kind) (rate(shopiq_db_errors_total[25s]))',
    "db_p95_latency_s": 'histogram_quantile(0.95, sum by (service, le) (rate(shopiq_db_query_duration_seconds_bucket[25s])))',
    "downstream_error_rate": 'sum by (service, target, kind) (rate(shopiq_downstream_errors_total[25s]))',
    "up": 'up',
    "pg_up": 'pg_up',
}


async def collect_metrics(start: datetime, end: datetime) -> tuple[dict[str, list[dict]], SourceStatus]:
    """Range queries over the incident window; returns {metric: [{labels, values:[(ts,val)]}]}."""
    t0 = time.perf_counter()
    span = max((end - start).total_seconds(), 60)
    step = max(int(span / 60), 5)
    out: dict[str, list[dict]] = {}
    errors = []
    async with httpx.AsyncClient(timeout=8) as client:
        for name, q in METRIC_QUERIES.items():
            try:
                res = await prom_range(client, q, start, end, step)
                out[name] = [{"labels": r["metric"], "values": [(float(t), float(v)) for t, v in r["values"]
                                                                  if v not in ("NaN", "+Inf", "-Inf")]} for r in res]
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{name}: {type(exc).__name__}")
    n = sum(len(v) for v in out.values())
    if errors and not out:
        st = SourceStatus("metrics", "unavailable", "Prometheus unreachable: " + "; ".join(errors[:3]))
    else:
        st = SourceStatus("metrics", "ok" if n else "empty", f"{n} series" + (f"; errors: {errors}" if errors else ""), n)
    st.duration_ms = round((time.perf_counter() - t0) * 1000, 1)
    return out, st


# ---------------------------------------------------------------- jaeger
def _us(dt: datetime) -> int:
    return int(dt.timestamp() * 1_000_000)


def normalise_trace(t: dict) -> dict:
    procs = {pid: p.get("serviceName") for pid, p in t.get("processes", {}).items()}
    spans = []
    for s in t.get("spans", []):
        tags = {tg["key"]: tg.get("value") for tg in s.get("tags", [])}
        parent = next((r["spanID"] for r in s.get("references", []) if r.get("refType") == "CHILD_OF"), None)
        events = []
        for lg in s.get("logs", [])[:5]:
            fields = {f["key"]: f.get("value") for f in lg.get("fields", [])}
            events.append({k: str(v)[:400] for k, v in fields.items() if k in ("event", "exception.type", "exception.message")})
        spans.append({
            "span_id": s["spanID"], "parent_id": parent, "service": procs.get(s.get("processID")),
            "operation": s.get("operationName"), "span_kind": tags.get("span.kind"), "start_us": s.get("startTime"), "duration_ms": s.get("duration", 0) / 1000,
            "error": bool(tags.get("error")) or str(tags.get("otel.status_code", "")).upper() == "ERROR"
                     or int(tags.get("http.status_code") or tags.get("http.response.status_code") or 0) >= 500,
            "status_code": tags.get("http.status_code") or tags.get("http.response.status_code"),
            "status_description": tags.get("otel.status_description"),
            "peer": tags.get("peer.service") or tags.get("server.address") or tags.get("net.peer.name"),
            "events": events,
        })
    spans.sort(key=lambda s: s["start_us"] or 0)
    root = next((s for s in spans if s["parent_id"] is None), spans[0] if spans else None)
    return {
        "trace_id": t.get("traceID"), "spans": spans, "span_count": len(spans),
        "root_service": root["service"] if root else None, "root_operation": root["operation"] if root else None,
        "start": datetime.fromtimestamp(root["start_us"] / 1e6, timezone.utc).isoformat() if root and root["start_us"] else None,
        "duration_ms": root["duration_ms"] if root else 0,
        "error": any(s["error"] for s in spans),
        "services": sorted({s["service"] for s in spans if s["service"]}),
    }


async def search_traces(start: datetime, end: datetime, service: str = "api-gateway", errors_only: bool = False,
                        limit: int = 50, min_duration_ms: int | None = None) -> tuple[list[dict], SourceStatus]:
    t0 = time.perf_counter()
    params: dict[str, Any] = {"service": service, "start": _us(start), "end": _us(end), "limit": limit}
    if errors_only:
        params["tags"] = json.dumps({"error": "true"})
    if min_duration_ms:
        params["minDuration"] = f"{min_duration_ms}ms"
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            r = await client.get(f"{get_settings().jaeger_url}/api/traces", params=params)
            r.raise_for_status()
            data = r.json().get("data") or []
    except Exception as exc:  # noqa: BLE001
        return [], SourceStatus("traces", "unavailable", f"Jaeger unreachable: {type(exc).__name__}")
    traces = [normalise_trace(t) for t in data]
    return traces, SourceStatus("traces", "ok" if traces else "empty", f"{len(traces)} traces ({service})", len(traces),
                                duration_ms=round((time.perf_counter() - t0) * 1000, 1))


async def get_trace(trace_id: str) -> dict | None:
    async with httpx.AsyncClient(timeout=8) as client:
        r = await client.get(f"{get_settings().jaeger_url}/api/traces/{trace_id}")
        if r.status_code == 404:
            return None
        r.raise_for_status()
        data = r.json().get("data") or []
    return normalise_trace(data[0]) if data else None


async def jaeger_dependencies(end: datetime, lookback_ms: int = 3_600_000) -> list[dict]:
    async with httpx.AsyncClient(timeout=8) as client:
        r = await client.get(f"{get_settings().jaeger_url}/api/dependencies",
                             params={"endTs": int(end.timestamp() * 1000), "lookback": lookback_ms})
        r.raise_for_status()
        return r.json().get("data") or []


# ---------------------------------------------------------------- health
async def check_health(services: list[dict]) -> dict[str, dict]:
    """Probe configured health URLs. Components without a URL are reported 'unknown' (never 'healthy')."""
    out: dict[str, dict] = {}
    async with httpx.AsyncClient(timeout=3) as client:
        for svc in services:
            url = svc.get("health_url")
            if not url:
                out[svc["id"]] = {"status": "unknown", "detail": "no direct health endpoint configured"}
                continue
            t0 = time.perf_counter()
            try:
                r = await client.get(url)
                body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
                status = "healthy" if r.status_code == 200 else "degraded"
                out[svc["id"]] = {"status": status, "http_status": r.status_code, "body": body,
                                  "latency_ms": round((time.perf_counter() - t0) * 1000, 1)}
            except httpx.TimeoutException:
                out[svc["id"]] = {"status": "unavailable", "detail": "health check timed out"}
            except httpx.TransportError as exc:
                out[svc["id"]] = {"status": "unavailable", "detail": f"unreachable: {type(exc).__name__}"}
    return out
