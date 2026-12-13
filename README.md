# TraceIQ — Trace the Failure. Discover the Cause.

AI-assisted **root-cause localization** for cloud-native systems.
CODERED'26 · Round 2 · Track: Niveus Solutions · **PS02 — AI Incident Investigation for Cloud-Native Systems**
Team **HexaCore**, BMS Institute of Technology and Management, Bengaluru (team leader: Sameer Barala).

## Problem
When PostgreSQL fails in `API Gateway → Order Service → Payment Service → PostgreSQL`, every caller alerts and the
gateway reports "checkout failed". Engineers must correlate logs, metrics and traces across services by hand to find
where the failure began.

Who it helps: the on-call engineer of a small team, at one step, which is finding the service where a failure started.
Google's SRE book describes the same difficulty:
- Overloaded services show [secondary symptoms "that can look like the root cause"](https://sre.google/sre-book/addressing-cascading-failures/),
  which makes debugging hard.
- [Effective Troubleshooting](https://sre.google/sre-book/effective-troubleshooting/) lists following irrelevant symptoms
  and misreading metrics as common pitfalls, and recommends forming hypotheses from telemetry and then testing them.
  TraceIQ follows that order: collect, hypothesise, test, decide.

We have not yet collected feedback from practising on-call engineers, so the time it would save them is an assumption.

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

## Where Gemini is used
Every feature uses the one model set in `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), through the Gemini API and the
`google-genai` SDK. The key stays in the backend.

| Feature | What Gemini does | Code |
|---|---|---|
| Investigation, round 1 | Reads up to 40 ranked evidence items and returns hypotheses that cite evidence IDs, in a fixed JSON format | `backend/app/investigation/engine.py` |
| Investigation, round 2 (only if needed) | Revises them using the results of extra read-only checks | same |
| Benchmark baseline | Answers one plain prompt holding the same telemetry, unranked | `backend/app/evaluation/` |
| Settings status | One tiny test request, cached for 10 minutes | `backend/app/gemini/client.py` |

Evidence ranking, citation checks, read-only checks, approval and recovery are ordinary code, not AI. Temporary API errors
are retried a limited number of times. After that the case is marked inconclusive with the error shown.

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

Sign in to TraceIQ with `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` from your `.env`.

## Quick demo (5 steps)
1. Store (http://localhost:8080): add a product to the cart and check out with test card `4242424242424242`.
   Every test card is approved; the store has no real payments.
2. Break the store from the Terminal (TraceIQ has no fault button):
   ```bash
   ./fault-lab/scripts/fault.sh F05
   ```
3. Send test orders so the failure shows up:
   ```bash
   ./fault-lab/scripts/fault.sh orders 10
   ```
4. TraceIQ *Dashboard*: the live traffic graph jumps up in red and the health banner turns red. Even one failed order
   turns it red, for 2 minutes after the last failure. Press **Investigate this** → **Create and investigate**, then
   on the case: **Submit decision** → **Approve recovery** → **Perform approved recovery** → **Verify recovery now**.
5. Put everything back:
   ```bash
   ./fault-lab/scripts/fault.sh reset
   ```
All ten faults, their undo commands and example output: [fault-lab/ERROR-COMMANDS.md](fault-lab/ERROR-COMMANDS.md).

## What is on each page
| Page | What it shows |
|---|---|
| Dashboard | Live health of the 4 services (red on any error in the last 2 minutes), live checkout traffic graph with failures in red, numbers, service map, latest diagnosis, recent orders |
| Incidents | Report an incident (title, description, severity, time window) and the list of cases |
| Case page | Investigation progress, ranked hypotheses with clickable evidence, human review, recovery approval, perform and verify |
| Service map · Telemetry | Live dependency graph; logs, metrics and traces explorer |
| Reports · Evaluation | Per-incident reports; benchmark of TraceIQ against a single-prompt baseline |
| Audit log · Settings | Every decision recorded; system status (Gemini, Prometheus, Jaeger, logs) and user management (admin) |
| My profile | Click your name at the bottom of the side menu: change display name and password |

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
| Test orders | `./fault-lab/scripts/fault.sh orders 10` |
| Start a break (all ten, Terminal only) | `./fault-lab/scripts/fault.sh F01` … `F10`; see `fault-lab/ERROR-COMMANDS.md` |
| Undo breaks | `fault.sh clear` (F02, F03, F05, F07–F10), `restore-db` / `restore-payment` / `restore-orders`, or `reset` for everything |
| What is broken now | `./fault-lab/scripts/fault.sh status` |
| Backend tests | `cd backend && uv run pytest -q` |
| Live Gemini tests | `cd backend && uv run --env-file ../.env pytest -m live` (uses quota) |
| Frontend tests | `cd frontend && npm ci && npx vitest run` |
| Browser E2E (stack running) | `cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test` |
| Benchmark (all scenarios) | `python3 scripts/evaluate.py` (needs `GEMINI_API_KEY`; ≈1–2 min per scenario) |

## Demo
Six-minute script, fallback plan and likely questions: [docs/demo-guide.md](docs/demo-guide.md).

## Roles
| Role | Can |
|---|---|
| Viewer (default for registrations) | view dashboards, incidents, telemetry, reports |
| Engineer | + create incidents, investigate, review diagnoses, approve/block/perform/verify recovery |
| Administrator | + benchmarks, user management, audit log |
Enforced server-side (`backend/app/auth/deps.py`). Password reset is administrator-assisted (no email provider).

## Documentation
[Architecture](docs/architecture.md) · [DER evidence ranking](docs/evidence-ranking.md) ·
[Fault scenarios & ground truth](docs/fault-scenarios.md) · [Evaluation methodology](docs/evaluation-methodology.md) ·
[Human review & recovery](docs/human-review-and-recovery.md) · [Demo guide](docs/demo-guide.md) ·
[Implementation status](IMPLEMENTATION_STATUS.md)

## Benchmark results
One run on 2026-12-10: 10 injected faults plus one healthy round, `gemini-3.5-flash-lite`, seed 42 (run `2addafd5`).
This is also the app's default model.

| | TraceIQ | Single-prompt baseline |
|---|---|---|
| Correct first answer (component **and** failure type) | 8/11 | 6/11 |
| Correct in top 3 | 8/11 | 6/11 |
| Valid evidence references | 95% | 84% |
| Relevant evidence among valid references | 88% | 82% |
| Mean investigation time | 4.3 s | 4.5 s |
| Gemini calls / input tokens | 14 / 126,839 | 14 / 189,510 |
| Estimated cost per incident | $0.0057 | $0.0072 |

Cost is tokens × [Google's paid-tier price](https://ai.google.dev/gemini-api/docs/pricing) read on 2026-12-10 ($0.30 input,
$2.50 output per million tokens). We run on the free tier. An investigation sends at most 40 evidence items per prompt, so
the cost of one incident should grow little as telemetry grows; we have not measured this on a larger system.

How to read this:
- TraceIQ missed F02, F03 and F10. It named an accepted component each time but the wrong failure type. The baseline
  got F03 right.
- The baseline missed F02, F07, F08, F09 and F10. On F09 it gave no scored answer: it cited 18 evidence items and our
  format allows 15. Had that answer been accepted and correct, the baseline would have scored 7/11.
- Counting only the component (checked after the run, not a planned metric), TraceIQ got 11/11 and the baseline 10/11.
  The difference is mostly in naming the failure type.
- One run per scenario is too few to claim a general advantage.
- An earlier run (`7cadd2a9`) also gave 8/11 and 6/11, but telemetry leaked between its scenarios, so it is not used.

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
See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md#known-issues). Highlights: one small test system with
injected faults and synthetic traffic, which is simpler than real operations; one benchmark run per scenario; Jaeger is in-memory; DER weights are hand-set; single worker; single
workspace (no multi-tenancy); PDF export uses the browser's print dialog.

## Future scope
Alert grouping, deployment-change correlation, fault replay, Kubernetes deployment, more data sources.

## Acknowledgements
FastAPI, SQLAlchemy, Alembic, Pydantic, google-genai, OpenTelemetry, Jaeger, Prometheus, PostgreSQL, React, Vite,
Tailwind CSS, Recharts, React Flow, TanStack Query, lucide, Playwright and their contributors.
