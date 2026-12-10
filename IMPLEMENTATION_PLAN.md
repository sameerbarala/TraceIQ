# TraceIQ — Implementation Plan

## 1. Product requirements (condensed from the team brief)
TraceIQ accepts an incident from an engineer, collects real logs / metrics / traces from the ShopIQ
microservice environment, redacts secrets, correlates events across service dependencies, ranks evidence
deterministically (DER), asks Google Gemini for structured ranked root-cause hypotheses citing evidence IDs,
independently validates those references, runs allowlisted read-only diagnostics, may collect more evidence
within a budget, reports uncertainty or an inconclusive result, and hands the result to a human for
confirm / correct / reject. A recovery recommendation then needs separate approval; after a human performs it,
TraceIQ verifies recovery with fresh health checks, telemetry and test requests. Everything is persisted as
an incident report. An evaluation harness compares TraceIQ with a single-prompt Gemini baseline over ten
reproducible fault scenarios.

## 2. Phases and dependencies
| Phase | Content | Depends on |
|---|---|---|
| 0 | Environment, docs, versions | – |
| 1 | Backend foundation (FastAPI, SQLite, Alembic, auth, RBAC, CSRF), frontend shell | 0 |
| 2 | ShopIQ: Postgres schema/seed, payment, orders, gateway, storefront | 0 |
| 3 | Observability (OTel→Collector→Jaeger, Prometheus, JSON logs) and fault lab | 2 |
| 4 | Telemetry collectors, redaction, correlation, DER, persisted jobs | 1, 3 |
| 5 | Gemini client, structured output, validation, diagnostics, budgets | 4 |
| 6 | All frontend pages wired to APIs | 1, 4, 5 |
| 7 | Review state machine, recovery approval/verification, reports | 5 |
| 8 | Baseline, ground truth, evaluator CLI, evaluation dashboard | 5, 7 |
| 9 | Full-stack integration + Playwright | all |
| 10 | Audit, README, demo guide | all |

## 3. Architecture decisions
- **SQLite + SQLAlchemy (sync) + WAL** for TraceIQ; FastAPI runs blocking DB calls in threadpool.
  Single in-process asyncio worker polls `investigation_runs` with status `queued`; on startup, runs left in
  `investigating` are marked `failed` with reason `interrupted_by_restart`.
- **Logs**: each ShopIQ service writes JSON lines to `/var/log/shopiq/<service>.log` (RotatingFileHandler,
  5 MB × 3) on a named volume, mounted read-only in TraceIQ backend. Survives service crashes; no Loki needed.
- **Traces**: Jaeger query HTTP API (`/api/traces`, `/api/dependencies`) read-only from TraceIQ.
- **Metrics**: Prometheus HTTP API (`/api/v1/query`, `/api/v1/query_range`) read-only from TraceIQ.
- **Faults**: ShopIQ services expose `/internal/lab/*` on the internal network, guarded by `LAB_TOKEN`.
  TraceIQ `lab` module (admin only) calls these. Stop/start scenarios (F01, F04, F06) are host scripts.
- **Gemini**: `google-genai` SDK, `response_mime_type=application/json` + `response_schema=<Pydantic model>`,
  re-validated with Pydantic. Retries with exponential backoff, timeout, token budget.
- **No Docker socket**, no shell tools, no arbitrary SQL. DB diagnostic is a fixed `SELECT 1` through a
  read-only role on a fixed host.

## 4. Database design (TraceIQ SQLite)
users, sessions (token hash, csrf token, expiry), services, service_dependencies, incidents,
investigation_runs (status, stage, round, model, tokens in/out, api_calls, error, timings),
evidence (run_id, code E001…, type log|metric|trace|diagnostic|health, source, service, timestamp,
trace_id, request_id, content JSON (redacted), der_score, der_factors JSON, sha256),
hypotheses (run_id, rank, component, category, description, reasoning, uncertainty, validation_status,
validation_details), hypothesis_evidence (hypothesis_id, evidence_id, relation supporting|contradicting),
diagnostic_checks, reviews, recovery_actions (recommendation version, status, approver, verification),
reports (JSON snapshot), evaluation_runs, evaluation_results, audit_logs.

ShopIQ PostgreSQL: products, customers, orders, order_items, payments (idempotency keys, status).

## 5. API design
As listed in the brief §20 (auth, admin, dashboard, services, telemetry, incidents, investigations,
evidence, review, recovery, lab, evaluation, reports, audit, settings). Consistent error envelope,
cookie session + `X-CSRF-Token` header on unsafe methods, pagination via `page` / `page_size` (max 100).

## 6. DER (Dependency-Aware Evidence Ranking)
score = Σ wᵢ·fᵢ with fᵢ ∈ [0,1]:
relevance-to-affected-service 0.15, dependency distance 0.15, time proximity 0.10,
shared trace/request id with failing requests 0.15, severity 0.15, metric anomaly 0.10,
propagation direction (downstream of affected = likely origin) 0.10, contradiction/health signal 0.05,
diversity bonus applied during greedy selection 0.05. Top-K selected with per-type and per-service caps.
Documented in `docs/evidence-ranking.md`.

## 7. Testing strategy
Pytest unit + API tests with a labelled `FakeGeminiClient`; live Gemini tests marked `live`;
Vitest for components; Playwright for the judge journey against a running stack.

## 8. Acceptance criteria
See brief §35; tracked one-by-one in `IMPLEMENTATION_STATUS.md`.
