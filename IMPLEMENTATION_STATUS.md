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

## In progress / remaining (in order)
1. Backend: incidents API, services/dependencies/dashboard API, telemetry collectors (log files, Prometheus, Jaeger, health), redaction, correlation, DER ranking, persisted job worker (`app/investigation/worker.py` is a placeholder).
2. Gemini client (`google-genai` 3.9.0: `client.aio.models.generate_content(..., config=GenerateContentConfig(response_mime_type="application/json", response_schema=Model))`), evidence validation, diagnostics allowlist, budgets, inconclusive handling.
3. Review state machine, recovery approval/verification, reports (JSON + PDF later).
4. Lab API (admin; calls ShopIQ internal endpoints with LAB_TOKEN; traffic generator) — host-script scenarios shown as instructions only.
5. Evaluation: baseline single-prompt, snapshot reuse, scorer vs ground truth, CLI `scripts/evaluate.py`, API.
6. Backend Dockerfile + add `traceiq-backend` / `traceiq-frontend` to running stack (compose entries already written, Dockerfiles missing).
7. Frontend (React/Vite/Tailwind/Recharts/React Flow/TanStack Query) — all 13 page groups. Not started.
8. Vitest, Playwright E2E, GitHub Actions CI, README + docs/*.md.

## Known issues
- Gateway/orders/payment each build the same image separately (slower build, harmless).
- Jaeger is in-memory (traces lost on restart); evidence snapshots in TraceIQ persist used excerpts.
- `postgres-exporter` uses the restricted probe role; some pg_* metrics may be unavailable, `pg_up` works.

## Tests executed
- 2026-12-10 `backend: uv run pytest -q` → 10 passed (auth/RBAC/CSRF/session expiry/rate limit/admin).
- Manual: healthy checkout, idempotent replay, F03 fault + reset (see above).

## Running stack right now
`docker compose ps` — ShopIQ + observability services are up (started session 1). Stop with `docker compose stop`.
