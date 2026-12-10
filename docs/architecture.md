# Architecture

```
            ┌──────────────── Docker Compose (localhost-bound ports) ─────────────────┐
 Browser ──▶│ traceiq-frontend (nginx, React build) ──/api──▶ traceiq-backend (FastAPI)│
            │                                                 │  SQLite volume       │
            │                                                 │  in-process worker   │
            │                          read-only ┌────────────┼────────────┐         │
            │                                    ▼            ▼            ▼         │
            │                             Prometheus      Jaeger     shopiq-logs (ro)│
            │                                ▲  scrape       ▲ OTLP       ▲ JSON     │
 Shopper ──▶│ shopiq-frontend ─▶ gateway ─▶ orders ─▶ payment ─┴─ otel-collector      │
            │                                 └──────┬──────┘                        │
            │                                   PostgreSQL ◀── postgres-exporter     │
            └──────────────────────────────────────────────────────────────────────────┘
                     traceiq-backend ──HTTPS──▶ Google Gemini API (google-genai SDK)
```

## Backend modules (`backend/app`)
`auth` (Argon2id, sessions, CSRF, RBAC) · `api` (routers) · `models` (SQLAlchemy) · `core` (config, db, registry,
audit, bootstrap) · `telemetry` (collectors, redaction) · `evidence` (candidates, DER, validation) · `gemini` (client,
schema, prompts) · `investigation` (engine, diagnostics, worker) · `recovery` (state machine, templates, verification)
· `reports` · `lab` · `evaluation`.

## Frontend (`frontend/src`)
React 19 + TypeScript + Vite 8 + Tailwind 4, TanStack Query for server state, React Router 7, Recharts 3, React Flow 12,
lucide icons. UI primitives follow the shadcn/ui pattern (cva + tailwind-merge) and were written by hand rather than
generated with the shadcn CLI. All requests go through `src/services/api.ts`; types mirror the Pydantic schemas in
`src/types/index.ts` (hand-maintained; OpenAPI at `/docs`).

## Data
TraceIQ SQLite (WAL, foreign keys) on volume `traceiq-data`, migrated by Alembic at startup. ShopIQ PostgreSQL on
`shopiq-pgdata`, schema/seed from `shopiq/database/*.sql` on first start. Raw metrics stay in Prometheus, traces in
Jaeger (in-memory); TraceIQ persists redacted evidence snapshots with SHA-256 hashes.
