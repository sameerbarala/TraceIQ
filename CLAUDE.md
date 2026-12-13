# CLAUDE.md — TraceIQ project instructions

Read this file, `AGENTS.md`, `IMPLEMENTATION_PLAN.md` and `IMPLEMENTATION_STATUS.md` before changing anything.
`IMPLEMENTATION_STATUS.md` is the source of truth for what is done, what is verified and what is next.

## Background
- Hackathon: CODERED'26, Round 2 (functional prototype judged live by industry experts, online).
- Team HexaCore (BMS Institute of Technology and Management, Bengaluru). Track: Niveus Solutions.
- Problem statement PS02 — AI Incident Investigation for Cloud-Native Systems.
- Project: **TraceIQ** — "Trace the Failure. Discover the Cause."
- Primary focus: **root-cause localization** across interconnected microservices using real telemetry,
  dependency-aware evidence ranking (DER), Google Gemini structured hypotheses, independent evidence
  validation, read-only diagnostics and human-controlled review / recovery approval.

Do NOT change the problem statement, rename the project, or turn it into a generic "paste logs, get answer" chatbot.

## Architecture (two applications, one Docker Compose stack)
- **TraceIQ** (investigation platform): `frontend/` (React + TS + Vite + Tailwind + shadcn-style components,
  Recharts, React Flow, React Router, TanStack Query) and `backend/` (FastAPI, Pydantic, SQLAlchemy, Alembic,
  SQLite, HTTPX, `google-genai` SDK, in-process single worker with persisted job state).
- **ShopIQ** (system under test): `shopiq/frontend` (static storefront served by nginx) → `shopiq/gateway`
  → `shopiq/orders` → `shopiq/payment` → PostgreSQL. Orders and Payment both persist to PostgreSQL.
- **Observability**: OpenTelemetry SDK in each ShopIQ service → OTel Collector → Jaeger; Prometheus scrapes
  `/metrics` of each service + postgres-exporter; structured JSON logs written to a rotated shared volume
  that TraceIQ mounts **read-only**.
- **Fault lab**: predefined scenarios F01–F10 (`fault-lab/scenarios/scenarios.json`), all started by a human from the
  Terminal with `fault-lab/scripts/fault.sh` (commands in `fault-lab/ERROR-COMMANDS.md`). Application-level faults
  use token-authenticated internal endpoints on ShopIQ services, called from inside the service container; container
  stop/start faults use `docker compose`. TraceIQ has no fault-injection page or endpoint and never gets the Docker
  socket; it only performs an approved recovery and runs the benchmark.
- **Evaluation**: `evaluation/` holds ground truth (isolated from the investigation engine), the single-prompt
  baseline and the CLI harness.

## Non-negotiable rules
- Never fabricate telemetry, evidence, AI responses, benchmark results or test results.
- No random/fake dashboard numbers. If data is missing, show "No data" / "Not evaluated".
- Gemini is called for real inside the product via `GEMINI_API_KEY`. No hardcoded AI responses.
  Test doubles are allowed only in automated tests and must be labelled as such.
- Ground-truth labels / fault scenario IDs must never reach `backend/app/investigation`, `backend/app/gemini`
  or any prompt. Only `backend/app/evaluation` (scoring) and `backend/app/lab` may read them.
- Gemini output is validated with Pydantic; diagnostics are an allowlist with fixed targets; no shell,
  SQL, script or arbitrary network execution derived from model output. Logs are untrusted data.
- Diagnosis confirmation and recovery approval are separate decisions; approval never executes anything;
  incidents resolve only after fresh verification.
- All authorization enforced server-side. New registrations are Viewer.
- Secrets only in `.env` (git-ignored). Never expose the Gemini key to the browser.
- Don't add Kubernetes, Kafka, Redis, Celery or multi-agent frameworks.

## Conventions
- Python 3.12 in containers, type hints, Pydantic v2 schemas in `app/schemas`, SQLAlchemy 2.0 typed models.
- UTC everywhere (`datetime.now(timezone.utc)`), ISO-8601 in APIs.
- Error responses: `{"error": {"code": str, "message": str, "details": any}}`.
- Frontend: TypeScript strict, API calls only through `src/services/api.ts`, types in `src/types`.
- Keep modules small; no speculative abstractions.

## Testing
- Backend: `cd backend && uv run pytest` (Gemini mocked with an explicit `FakeGeminiClient` test double).
- Live Gemini: `uv run pytest -m live` (needs real key; skipped otherwise).
- Frontend: `cd frontend && npm test` (Vitest). E2E: `cd tests/e2e && npx playwright test` (needs running stack).
- Never mark something complete in IMPLEMENTATION_STATUS.md without running its verification.
