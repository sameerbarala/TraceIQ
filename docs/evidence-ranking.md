# Dependency-Aware Evidence Ranking (DER)

DER is TraceIQ's internal name for a deterministic, explainable evidence-selection step (`backend/app/evidence/der.py`).
It is an engineering heuristic, not a claim of a novel algorithm. It runs **before** Gemini so that the model sees a
compact, dependency-aware evidence set instead of raw telemetry, and so that selection does not depend on the model.

## Candidate evidence (`app/evidence/candidates.py`)
| Source | Candidate | Polarity |
|---|---|---|
| JSON log files | WARNING/ERROR lines grouped by (service, level, event, normalised message) with count, first/last seen, trace IDs, a sample | abnormal |
| JSON log files | count of successful (<400) requests per service | normal (potential contradiction) |
| JSON log files | `service_started` events | abnormal (restart signal) |
| Prometheus | per-service series for request rate, 5xx ratio, p50/p95 latency, DB errors, DB latency, downstream errors, `up`, `pg_up`; compared with a 10-minute pre-window baseline | abnormal if thresholds crossed, else normal |
| Jaeger | each failing/slow gateway trace, summarised by its **deepest failing span** (likely origin in that request) | abnormal |
| Health checks | current `/health` of each service | abnormal if not healthy |

All candidates are redacted (`app/telemetry/redaction.py`) before scoring, storage or prompting.

## Score
`score = Σ wᵢ · fᵢ`, every `fᵢ ∈ [0,1]`; the factor breakdown is stored with each evidence row and shown in the UI.

| Factor | Weight | Definition |
|---|---|---|
| relevance | 0.15 | 1.0 same service as incident; 0.8 a (transitive) dependency of it; 0.5 a caller of it; 0.2 other; 0.3 no service |
| distance | 0.15 | 1 / (1 + undirected hops in configured graph) |
| time | 0.10 | 1 − |t − onset| / window, onset = earliest abnormal log/trace in window |
| shared_ids | 0.15 | share of the candidate's trace IDs that belong to failing traces |
| severity | 0.15 | ERROR/5xx/down 1.0 · latency 0.8 · WARNING 0.6 · normal ≈0.1–0.2 |
| anomaly | 0.10 | metric deviation from pre-window baseline (1.0 for non-metric abnormal items) |
| propagation | 0.10 | depth of the service among *erroring* services along call direction (deepest = 1.0) — errors propagate upstream, so the deepest erroring dependency is the most likely origin |
| contradiction | 0.05 | 1.0 for normal-behaviour evidence, so it survives selection |
| diversity | 0.05 | applied during selection as a penalty per already selected item of the same (type, service) |

## Selection
1. Reserve up to 4 normal-behaviour items (one per service) so contradictions are not filtered out.
2. Greedy pick by `score − 0.05 × already_selected(type, service)`, cap 5 per (type, service), until `INVESTIGATION_MAX_EVIDENCE` (default 40).
3. Diagnostics are added as evidence directly (not ranked). A second round adds the next 10 ranked items of suspected components.

## Known limitations
Thresholds are hand-set for ShopIQ; weights were not tuned on held-out data; the configured graph is assumed correct
(observed-vs-configured differences are only displayed, not used in scoring).
