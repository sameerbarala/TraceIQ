# IMPLEMENTATION_STATUS.md

Last updated: 2026-12-10 (session 1). Read `CLAUDE.md` first.

## Environment (verified session 1)
- macOS, Python 3.13 (host, via `uv`), Node 24.15, npm 11, Docker 29.8 (Docker Desktop), git.
- **Docker Desktop could not reach `docker.io` directly** (auth.docker.io unreachable from the VM) while the
  host could. Workaround: `HUB_MIRROR=mirror.gcr.io` in `.env` (compose + Dockerfiles take `HUB_MIRROR`;
  default `docker.io`). Container DNS was intermittently failing during the first build; a retry succeeded.
- `.env` was generated locally with random secrets (git-ignored). `GEMINI_API_KEY` is **empty** → the team must
  add it before any live investigation.

## Completed and verified
| Item | Verification |
|---|---|
| Project docs: CLAUDE.md, AGENTS.md, IMPLEMENTATION_PLAN.md | written |
| ShopIQ Postgres schema + seed (`shopiq/database`) incl. restricted `traceiq_probe` role | container healthy, products served |
| ShopIQ payment / orders / gateway services (FastAPI, asyncpg, idempotency keys) | `curl` checkout via storefront nginx → 200 `paid`; same idempotency key replays same order |
| Storefront (`shopiq/frontend`, static, nginx proxy `/api`) | catalogue JSON served via :8080; UI not yet clicked through in a browser |
| JSON structured logs → shared volume `shopiq-logs` | log lines contain request_id, trace_id, span_id, status, duration |
| Prometheus scraping 3 services + postgres-exporter | `up` = 1 for all four components |
| OTel → collector → Jaeger | Jaeger lists api-gateway, order-service, payment-service |
| Fault knobs `/internal/lab/{state,apply,reset}` (LAB_TOKEN) | F03 bad credentials → real `InvalidPasswordError`, checkout 502; reset restores |
| Fault catalogue `fault-lab/scenarios/scenarios.json` + host script `fault-lab/scripts/fault.sh` | file written; F01/F04/F06 script not yet executed |
| Ground truth `evaluation/ground-truth/ground-truth.json` (isolated) | written |
| TraceIQ backend foundation: settings, SQLite (WAL, FK), all models, Alembic initial migration, auth (Argon2id, hashed session tokens, HttpOnly cookie, CSRF header, login rate limit), RBAC, admin users, audit log, bootstrap admin + judge account | `cd backend && uv run pytest` → **10 passed** |

| Backend investigation engine: telemetry collectors (`app/telemetry/sources.py`), redaction, candidate building + correlation (`app/evidence/candidates.py`), DER (`app/evidence/der.py`), Gemini client/schema/prompts (`app/gemini/`), validation (`app/evidence/validation.py`), allowlisted diagnostics, multi-round orchestration (`app/investigation/engine.py`), persisted single worker + restart reconciliation | pytest (labelled `FakeGeminiClient`) + **live run against real ShopIQ fault F05**: 12+ real evidence items, 2 real diagnostics, run ended `inconclusive: gemini_missing_key` (correct, key not set) |
| Review / recovery state machine, recommendation templates, approval hash binding, perform (approved-only), verification (health + DB probe + live checkouts), reports JSON export | pytest bypass tests (perform/verify/approve-with-stale-hash/viewer) |
| Lab API (scenarios, status/history, inject, emergency reset, traffic) | live: F05 inject + 10 checkouts all failed + reset |
| Evaluation runner/scoring/API (`app/evaluation/`) | scoring unit test only; **no live benchmark yet (needs Gemini key)** |
| Backend Docker image + container in compose | container healthy, migrations ran, admin bootstrap login works |

## In progress / remaining (in order)
0. **Add GEMINI_API_KEY to .env**, `docker compose up -d --build traceiq-backend`, run a live investigation and confirm structured output works with the chosen model (response_schema from Pydantic incl. maxItems constraints — untested against live API).
5. CLI `scripts/evaluate.py` (host-side; can run F01/F04/F06 via docker compose) — not written yet.
7. Frontend (React/Vite/Tailwind/Recharts/React Flow/TanStack Query) — all 13 page groups. Not started.
8. Vitest, Playwright E2E, GitHub Actions CI, README + docs/*.md.

## Known issues
- Gateway/orders/payment each build the same image separately (slower build, harmless).
- Jaeger is in-memory (traces lost on restart); evidence snapshots in TraceIQ persist used excerpts.
- `postgres-exporter` uses the restricted probe role; some pg_* metrics may be unavailable, `pg_up` works.

## Tests executed
- 2026-12-10 `backend: uv run pytest -q` → 10 passed (auth/RBAC/CSRF/session expiry/rate limit/admin).
- 2026-12-10 `backend: uv run pytest -q` → **29 passed** (adds engine, DER, redaction, validation, Gemini failure kinds, missing telemetry, cancellation, restart reconciliation, review/recovery bypass, reports, scoring).
- Manual: healthy checkout, idempotent replay, F03 fault + reset (see above).

## Running stack right now
`docker compose ps` — ShopIQ + observability services are up (started session 1). Stop with `docker compose stop`.
