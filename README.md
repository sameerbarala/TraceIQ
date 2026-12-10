# TraceIQ — Trace the Failure. Discover the Cause.

AI-assisted **root-cause localization** for cloud-native systems.
CODERED'26 · Round 2 · Track: Niveus Solutions · **PS02 — AI Incident Investigation for Cloud-Native Systems**
Team **HexaCore**, BMS Institute of Technology and Management, Bengaluru (team leader: Sameer Barala).

## Problem
When PostgreSQL fails in `API Gateway → Order Service → Payment Service → PostgreSQL`, every caller alerts and the
gateway reports "checkout failed". Engineers must correlate logs, metrics and traces across services by hand to find
where the failure began.

## Solution
TraceIQ takes an engineer's incident report, collects **real** telemetry from a running microservice system (ShopIQ),
redacts secrets, correlates events, ranks evidence with **Dependency-Aware Evidence Ranking (DER)**, asks **Google
Gemini** for schema-validated ranked hypotheses citing evidence IDs, **independently validates** those citations, runs
**allowlisted read-only diagnostics**, reports uncertainty or an inconclusive result, and hands control to a human:
confirm / correct / reject, then a **separate** recovery approval, then **verification** with fresh checks. Every
incident gets a persistent report; a benchmark compares TraceIQ with a single-prompt Gemini baseline.

Our contribution is the combination: dependency-aware evidence selection + correlated telemetry + structured Gemini
hypotheses + independent evidence verification + bounded diagnostics + human-controlled decisions. Commercial tools
(Datadog, Dynatrace, Grafana) offer related AI-assisted investigation; TraceIQ aims to be a lightweight, transparent,
locally reproducible workflow, and we report measured results rather than claim superiority.

Architecture diagram and module map: [docs/architecture.md](docs/architecture.md).

## Technology
React 19, TypeScript, Vite 8, Tailwind 4, shadcn-style components, Recharts, React Flow, TanStack Query, React Router ·
Python 3.12, FastAPI, Pydantic 2, SQLAlchemy 2, Alembic, HTTPX, `google-genai` 3.9 · SQLite (TraceIQ), PostgreSQL 16
(ShopIQ) · Argon2id, server-side sessions, HttpOnly cookies, CSRF header, RBAC · OpenTelemetry SDK + Collector,
Jaeger, Prometheus, postgres-exporter, JSON logs · Docker Compose · Pytest, Vitest, Playwright, GitHub Actions.

## Prerequisites
Docker Desktop (≈4 GB RAM free), Git. For development/tests: Python 3.12+ with [uv](https://docs.astral.sh/uv/),
Node.js 24. A Google Gemini API key from https://aistudio.google.com/apikey.

## Setup (run every command in the `TraceIQ/` folder)
1. Create your environment file:
   ```bash
   cp .env.example .env
   ```
2. Open `.env` in an editor and fill: `GEMINI_API_KEY`, `SECRET_KEY`, `SHOPIQ_DB_PASSWORD`, `SHOPIQ_PROBE_PASSWORD`,
   `LAB_TOKEN`, `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` and optionally `DEMO_USER_EMAIL` /
   `DEMO_USER_PASSWORD` (judge account, engineer role). Passwords need 10+ characters with a letter and a number.
   Generate random values with:
   ```bash
   python3 -c "import secrets;print(secrets.token_urlsafe(24))"
   ```
   If image pulls fail with `auth.docker.io ... network is unreachable`, set `HUB_MIRROR=mirror.gcr.io`.
   `.env` is git-ignored — never commit it.
3. Start everything (first build takes several minutes):
   ```bash
   docker compose up --build -d
   ```
   Migrations, the service registry, the admin and the demo account are created automatically on backend start.
   To (re)create users manually:
   ```bash
   docker compose exec traceiq-backend python -m app.core.bootstrap
   ```

## URLs (bound to 127.0.0.1)
| What | URL |
|---|---|
| TraceIQ UI | http://localhost:5173 |
| TraceIQ API | http://localhost:8000 |
| Swagger / OpenAPI | http://localhost:8000/docs |
| ShopIQ store | http://localhost:8080 |
| Prometheus | http://localhost:9090 |
| Jaeger | http://localhost:16686 |
PostgreSQL, the collector and ShopIQ internal services are on private Docker networks only.

## Everyday commands
| Task | Command |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f traceiq-backend` |
| Stop (keeps data) | `docker compose stop` |
| Start again | `docker compose start` |
| Rebuild after code change | `docker compose up --build -d traceiq-backend traceiq-frontend` |
| Remove containers (keeps volumes) | `docker compose down` |
| **Delete all data** (volumes) | `docker compose down -v` — destructive, only when you want a clean slate |
| Test traffic | UI: Fault Lab → *Send checkouts* (admin) |
| Container-stop faults | `./fault-lab/scripts/fault.sh F01` / `F04` / `F06`, restore with `restore-db` / `restore-payment` / `restore-orders` or `reset` |
| App-level faults | UI: Fault Lab → *Inject* (F02, F03, F05, F07–F10); *Emergency reset* |
| Backend tests | `cd backend && uv run pytest -q` |
| Live Gemini tests | `cd backend && uv run pytest -m live` (none written yet — see status) |
| Frontend tests | `cd frontend && npm ci && npx vitest run` |
| Browser E2E (stack running) | `cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test` |
| Benchmark (all scenarios) | `python3 scripts/evaluate.py` (needs `GEMINI_API_KEY`; ≈1–2 min per scenario) |

## Demo
Step-by-step judge script: [docs/demo-guide.md](docs/demo-guide.md).

## Roles
| Role | Can |
|---|---|
| Viewer (default for registrations) | view dashboards, incidents, telemetry, reports |
| Engineer | + create incidents, investigate, review diagnoses, approve/block/perform/verify recovery |
| Administrator | + fault lab, benchmarks, user management, audit log |
Enforced server-side (`backend/app/auth/deps.py`). Password reset is administrator-assisted (no email provider).

## Documentation
[Architecture](docs/architecture.md) · [DER evidence ranking](docs/evidence-ranking.md) ·
[Fault scenarios & ground truth](docs/fault-scenarios.md) · [Evaluation methodology](docs/evaluation-methodology.md) ·
[Human review & recovery](docs/human-review-and-recovery.md) · [Demo guide](docs/demo-guide.md) ·
[Implementation status](IMPLEMENTATION_STATUS.md)

## Benchmark results
**Not evaluated yet** — no Gemini key was available while building. Run `python3 scripts/evaluate.py` and the measured
results appear on the Evaluation page and in `evaluation/results/`.

## Security notes
Argon2id hashes; 256-bit session tokens stored as SHA-256; HttpOnly SameSite=Strict cookie (`COOKIE_SECURE=true` behind
HTTPS); CSRF header on unsafe methods; login rate limiting; ORM-parameterised queries; restricted CORS; redaction of
keys, passwords, tokens, connection strings and card numbers before storage/prompting; telemetry treated as untrusted
data in prompts; Gemini output limited to closed enums (components, categories, diagnostic tools); no shell/SQL/network
execution derived from model output; no Docker socket in TraceIQ; audit log of all decisions. Prototype — not
penetration-tested.

## Data provenance
All products, customers and cards are synthetic. Telemetry is generated by the running ShopIQ services. No real payments.

## Known limitations
See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md#known-issues). Highlights: Gemini integration not yet validated
against the live API in this repo's history; Jaeger is in-memory; DER weights are hand-set; single worker; single
workspace (no multi-tenancy); PDF export uses the browser's print dialog.

## Future scope
Alert grouping, deployment-change correlation, fault replay, Kubernetes deployment, more data sources.

## Acknowledgements
FastAPI, SQLAlchemy, Alembic, Pydantic, google-genai, OpenTelemetry, Jaeger, Prometheus, PostgreSQL, React, Vite,
Tailwind CSS, Recharts, React Flow, TanStack Query, lucide, Playwright and their contributors.
