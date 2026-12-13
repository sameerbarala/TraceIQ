# Fault scenarios and ground truth
Catalogue: `fault-lab/scenarios/scenarios.json` (no labels). Ground truth: `evaluation/ground-truth/ground-truth.json`.

| ID | Scenario | How it is produced (real behaviour) | Mode | Ground truth (component / category) |
|---|---|---|---|---|
| F01 | PostgreSQL stopped | `docker compose stop shopiq-postgres` | host script | postgresql / unavailable |
| F02 | Incorrect DB hostname | payment reconnects to `shopiq-postgres-old` → DNS failure | lab API | payment-service (or postgresql) / connection_configuration |
| F03 | Invalid DB credentials | payment reconnects with wrong password → PostgreSQL auth error | lab API | payment-service (or postgresql) / authentication_failure |
| F04 | Payment service stopped | `docker compose stop shopiq-payment` | host script | payment-service / unavailable |
| F05 | Payment internal error | payment handler raises → HTTP 500 | lab API | payment-service / application_error |
| F06 | Order service stopped | `docker compose stop shopiq-orders` | host script | order-service / unavailable |
| F07 | Slow payment | 7 s sleep; orders times out at 5 s | lab API | payment-service / latency |
| F08 | Slow order processing | 3 s sleep in order handler | lab API | order-service / latency |
| F09 | Slow database | `SELECT pg_sleep(2.5)` before each DB op | lab API | postgresql / latency |
| F10 | Pool exhaustion | payment holds all 5 pooled connections; acquires time out | lab API | postgresql (or payment-service) / resource_exhaustion |

Categories: availability (F01, F04, F06), configuration (F02, F03), application (F05), latency (F07–F09), resource (F10).

Every break is started by a person in the Terminal: `./fault-lab/scripts/fault.sh F01` … `F10` (full list in
`fault-lab/ERROR-COMMANDS.md`). Undo with `fault.sh clear` (app-level knobs) or `fault.sh reset` (also starts stopped
containers). TraceIQ has no page or API endpoint that starts a fault; it only performs an approved recovery. Lab endpoints require `LAB_TOKEN` and accept only the
predefined knobs (`shopiq/common/shopiq_lab.py`). TraceIQ has no Docker access.
