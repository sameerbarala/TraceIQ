# IMPLEMENTATION_STATUS.md

Last updated: 2026-12-13 (Round 2 emergency stabilization). Read `CLAUDE.md` first.

## Dashboard frontend restoration (13 December 2026)

- Restored the TraceIQ frontend from `3d77b14` to match the supplied dashboard screenshots. Verified the deployed dashboard at port 5173, including the service health card, Prometheus checkout chart, service map, and latest diagnosis. Nine Vitest tests and the TypeScript check passed.

## Final Round 2 verification (13 December 2026)

- GO for the F05 demo. All four demo components were healthy and a browser checkout paid. Fault scenarios stayed in isolated QA.
- Fresh Gemini cases confirmed Payment application error (supported), Order unavailable (partially supported), and Payment latency (partially supported). All recovered after explicit restoration and retained reports, failed attempts, and audit events.
- Final checks passed: 62 Pytest, 9 Vitest, 3 Playwright, TypeScript, the production build, and browser page smokes. One standalone live test was deselected. The Gemini settings probe succeeded.
- Verified the interrupted benchmark remains readable and exportable. The completed historical comparison is documented in the repository. No benchmark was started. See [ROUND2_FINAL_STATUS.md](ROUND2_FINAL_STATUS.md).

## Round 2 emergency stabilization (13 December 2026)

- Added operation-specific evidence validation, correlated multi-hop citations, and explicit missing vs. existing references. Kept health probes separate from business-operation evidence.
- Aligned the dashboard checkout count, error ratio, and chart with observed gateway request logs. The dashboard distinguishes probe reachability and business-operation degradation.
- Recovery verifies five fresh paid checkouts and checks their latency for latency incidents. Failed verification attempts are retained alongside the resolution report and audit history.
- Verified in an isolated Compose project: F05 supported, F06 and F07 partially supported with the expected leading component. All three failed verification under fault and resolved after restoration. The Playwright F05 journey verified a separate approval and explicit in-app recovery.
- Latest checks: 62 backend tests, 9 frontend tests, TypeScript, production and Compose builds, and 3 Playwright tests passed. The live unit test was deselected and the benchmark was not rerun. See [ROUND2_FINAL_STATUS.md](ROUND2_FINAL_STATUS.md).

## Environment (verified)
- macOS, host Python 3.13 via `uv`, Node 24.15, Docker 29.8 (Docker Desktop), git.
- Docker Desktop could not reach `docker.io` directly; `.env` uses `HUB_MIRROR=mirror.gcr.io` (configurable).
- `.env` was generated with random local secrets (git-ignored). `GEMINI_API_KEY` is set and works. It is a free-tier key (20 requests/day were allowed for `gemini-3.6-flash`); `.env` now uses `gemini-3.5-flash-lite`.
- Whole stack (11 containers) is running: `docker compose ps`.

## Completed and verified
| Area | Verification performed |
|---|---|
| ShopIQ: Postgres schema/seed, payment/orders/gateway (FastAPI+asyncpg, idempotency), static storefront | curl + Playwright: healthy checkout → `paid`; idempotent replay; failing checkout under fault |
| Observability: JSON logs (shared ro volume), Prometheus (+postgres-exporter), OTel→Collector→Jaeger | all 4 `up`=1; Jaeger lists 3 services; logs carry request/trace/span IDs |
| Fault lab: token-guarded knobs, F02/F03/F05/F07–F10 via API, F01/F04/F06 host script | all ten (F01–F10) injected live and reset during the benchmark |
| Auth/RBAC/CSRF/sessions/rate limit/admin users/audit/bootstrap | pytest |
| Investigation engine: collectors, redaction, candidates, DER, Gemini client (google-genai 3.9 structured output), validation, allowlisted diagnostics, 2-round orchestration, cancellation, restart reconciliation | pytest with labelled `FakeGeminiClient`; live with `gemini-3.6-flash`: F05 → payment-service/application_error (correct); F01 → postgresql/connection_configuration (component correct, category should be `unavailable`) |
| Review/recovery state machine, hash-bound approval, perform/verify, reports (JSON) | pytest bypass tests; live F05 confirm → approve → perform → verify passed via Playwright |
| Evaluation: runner, scoring, operator host-ack flow, API, `scripts/evaluate.py` | unit tests; full 11-scenario run 2addafd5 on `gemini-3.5-flash-lite`: TraceIQ 8/11, baseline 6/11 (README has the caveats) |
| Frontend: all 13 page groups wired to live APIs (landing, auth, dashboard, incidents, investigation/results/review/recovery, service map, telemetry logs/metrics/traces, fault lab, reports, evaluation, settings/users, audit) | `tsc` clean, `vite build` ok, every page opened in a browser against the live stack with no console errors |
| Docs: README, docs/*.md, CI workflow | written; CI not run on GitHub (no remote) |

## Session 3 (Round 2 preparation)
Checked against the official PS02 brief (https://www.codered26.xyz/tracks/track-1/problems/ps-2).
- Sign-up explains each mistake, trims input and rejects blank names; signed-in users skip the login form.
- Dashboard: *Investigate this* (prefilled from observed health only), latest diagnosis, benchmark score, recent orders.
- Cost from a dated price table; older runs filled in from their stored token counts at startup (`backfill_costs`).
- README section on Gemini use; SRE sources; six-minute demo guide.

## Session 4 (visual redesign, frontend only)
- Every screen restyled in soft lavender, powder blue and sage. Tokens are in `frontend/src/index.css`; status always has an icon and a word.
- Fonts: Manrope and Geist Mono, served by the app itself. Removed `Flap.tsx` and `MetroMap.tsx`; added `StoreScene.tsx` (the drawn store model on the landing and sign-in pages) and `CaseParts.tsx`.
- Charts leave a gap where Prometheus has no samples.
- Checked in a browser at 1440, 1024, 820 and 390 px: no page errors or sideways scrolling. The service map was reloaded 64 times across these widths with no service outside the frame.
- `public/case.png` is a screenshot of a real diagnosis (case #39).

## Session 5 (2026-12-13: Terminal-only faults, live error graph, profile page, store refresh)
| Change | Verified by |
|---|---|
| Fault lab page and `/api/lab/*` removed; every fault F01–F10 started from the Terminal with `fault-lab/scripts/fault.sh` (`fault-lab/ERROR-COMMANDS.md`) | all ten started and undone live (each: 3 orders while broken, 3 after undo all paid); pytest `test_traceiq_has_no_fault_injection_endpoints` |
| Dashboard live checkout graph (Prometheus, 5 s refresh); failed requests drawn in red, card turns red with "Errors now" | screenshot during F05 (95% failing shown) and "No errors right now" when healthy |
| Affected-service field removed from incident form/list/reports (backend default `api-gateway`) | tsc, vitest, Playwright journey (case #63 resolved) |
| Profile + change password moved to *My profile* (sidebar name); Settings keeps system status + user management | screenshots of both pages |
| Health turns red on any 5xx in the last 2 minutes (counts first error after a restart); dashboard refresh 5 s | live: 1 failed order → 3 services red at 20/60/100 s, green at ~150 s; screenshot |
| Journey E2E plays the reviewer: corrects Gemini when its top answer is not the started fault (F05), then the approved recovery must still clear it | Playwright 3/3 passed (13 Dec, after one run where Gemini named PostgreSQL for F05) |
| ShopIQ: refreshed storefront, checkout with order summary; declined test card removed (every card authorized) | screenshots; `fault.sh orders` all paid when healthy |

## Tests executed (latest)
- 2026-12-13 final check: pytest 43 passed; tsc clean; vitest 9 passed; vite build OK; all ten faults started and undone live; Playwright 3 passed.
- `cd backend && uv run pytest -q` → **43 passed**
- `cd backend && uv run --env-file ../.env pytest -m live` → **1 passed** (real Gemini, uses quota)
- `cd tests/e2e && npx playwright test` → **3 passed**: sign-up/sign-out/sign-in, judge demo sign-in, and the full journey from *Investigate this* to verified recovery with a real diagnosis
- `cd frontend && npx vitest run` → 9 passed

The journey test also passes when Gemini is unavailable, but then skips recovery. The latest run (case #48) got a real diagnosis and verified the recovery; the run before it (case #47) ended inconclusive.

If macOS has moved this folder's files to iCloud, tests run from the Desktop can time out before starting. The latest vitest and pytest runs used a copy outside the Desktop.

## Next steps (in order)
1. Commit sessions 2, 3 and 4. The user will push to GitHub themselves; then confirm CI is green.
2. Decide on the 15-item evidence citation limit in `app/gemini/schemas.py`: it cost the baseline its F09 answer. Changing
   it requires a new benchmark run.
3. Look at the F02, F03 and F10 failure types. Do not tune prompts to the ground truth of individual scenarios.
4. P1: server-side PDF export (currently 501 + browser print), code-splitting the 500 kB bundle, screenshots in README.

## Benchmark history
| Run | Model | Top-1 TraceIQ / baseline | Valid? |
|---|---|---|---|
| 9d16c97e | gemini-3.6-flash | – | No: daily quota ran out in scenario 2 of 11 |
| 7cadd2a9 (seed 42) | gemini-3.5-flash-lite | 8/11 / 6/11 (top-3: 9/11 / 6/11) | Preliminary: the 30 s lookback, 1-minute rates and 10-minute metric baseline carried the previous scenario's fault into the next (seen in H00 after F07 and F08 after F01). Affects both approaches. |
| **2addafd5** (seed 42) | gemini-3.5-flash-lite | **8/11 / 6/11** (top-3: 8/11 / 6/11) | Yes: at least 85 s between one window ending and the next scenario's first metric read. Baseline F09 was rejected for format, not judged wrong. |

The leak in 7cadd2a9 was fixed in `evaluation/runner.py` (quiet period + healthy baseline per scenario). Prompts, ground truth and
scoring were not changed.

## Gemini notes
- `gemini-2.5-flash` is listed but closed to new keys; `gemini-3.7-flash` was overloaded (503/timeouts) on 2026-12-10.
- Pydantic size limits made Gemini reject the schema ("too many states"). `wire_schema()` sends them as descriptions;
  Pydantic still enforces them on the reply.
- The status page does a real test generation (cached 10 min), which spends one request.
- A used-up daily quota is `quota_exhausted`: not retried, and it stops a benchmark.

## Known issues / limitations
- Jaeger is in-memory: traces vanish on restart (evidence snapshots in TraceIQ survive).
- Jaeger `/api/dependencies` edges may be empty with the in-memory store; the map then shows "configured only".
- DER thresholds/weights hand-set; one benchmark run per scenario → indicative only.
- `postgres-exporter` uses the restricted probe role; only `pg_up` is relied on.
- Single in-process worker; one evaluation at a time; evaluation incidents are hidden from the dashboard, and from the incident list unless *Show benchmark cases* is ticked.
- Frontend types are hand-maintained mirrors of Pydantic schemas (no codegen).
- shadcn/ui components are hand-written in the shadcn pattern, not generated by the shadcn CLI.
- Evaluation results directory mount may not be writable by the container user; JSON export via API always works.
