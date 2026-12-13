# TraceIQ Round 2 final verification

**GO for the F05 live demonstration.** Verified on 13 December 2026. TraceIQ and ShopIQ responded on the demo ports, all four monitored components were healthy, and a fresh browser checkout appeared as paid in order history. Fault testing ran only in the isolated QA stack.

## Live scenario results

| Scenario | Observed diagnosis and evidence | Recovery |
| --- | --- | --- |
| **F05 · QA case 6** | 2/2 healthy checkouts paid, then 3/3 failed. Gateway, Order, and Payment showed degraded while their health endpoints returned 200. PostgreSQL was reachable. Gemini led with **Payment application error**, independently **supported**. Order E009 was accepted as propagated. Independent replay of the stored evidence linked Gateway E001 to direct Payment E004 and treated healthy Payment E018 as context. | Separate confirmation and approval. Verification failed under the active fault, then passed with 5/5 paid checkouts after restoration. |
| **F06 · QA case 7** | 3/3 checkouts failed. Order was unavailable and the reachable Gateway was degraded. Gemini led with **Order unavailable**, **partially supported**. It left the crash versus DNS mechanism unconfirmed. | Verification failed while stopped and briefly during restart, then passed with 5/5 paid checkouts. |
| **F07 · QA case 8** | 3/3 checkouts timed out at about 5 s while Payment remained reachable. A direct Payment operation returned HTTP 200 in **7,004 ms**. Gemini led with **Payment latency**, **partially supported**. | The latency check failed under fault. After restoration, 5/5 checkouts paid, with an **11 ms** maximum against the **1,500 ms** limit. |

Cases 6–8 resolved with failed attempts, audit events, and JSON reports intact. Playwright case 5 independently verified F05 through the UI, including separate approval, explicit in-app recovery, and a persisted report. Recovery before approval and Viewer approval attempts were refused.

## Regressions and page checks

- **Automated:** 62 Pytest, 9 Vitest, and 3 Playwright tests passed. TypeScript, the frontend production build, Compose checks, and backend startup passed. One standalone live-marked test was deselected. No test failed in the final pass.
- **Evidence and dashboard:** Verified operation-specific contradictions, fabricated citation rejection, multi-hop propagation, incident-window isolation, separate current diagnostics, and direct evidence ranking. Gateway was the automatic incident default and the form required no service selection. Live traffic showed separate idle, measured zero-failure, and failure states. Deterministic tests also covered missing and stale telemetry. Prior diagnoses were labeled historical. The UI displayed DER N/A for diagnostics, separate execution and finding labels, model confidence, and qualified uncertainty.
- **Failure handling and access:** Deterministic tests covered Gemini 503, 429, timeout, malformed output, and missing telemetry. Failed investigations stayed inconclusive, and Viewer, Engineer, and Admin checks passed.
- **Browser:** 14 TraceIQ smoke checks covered landing, dashboard, incident form/history, investigation, citations, diagnostics, service map, logs/metrics/traces, reports, evaluation, audit, and settings/user management. Login and registration also passed in Playwright. ShopIQ catalogue, cart, checkout, and history passed on the demo stack. JSON export and the browser print action passed. Server-side PDF remains unimplemented.
- **Gemini:** Six live investigation calls and one successful connectivity probe used `gemini-3.5-flash-lite`. The demo stack reports that same model configured. F05’s exact exception class remains an inference from log wording. F06’s model prose described Gateway health more positively than the checkout evidence, while the dashboard correctly showed degradation. Fault expiry is manual. Five paid checks can miss intermittent faults. Vite still warns about the large frontend bundle.

## Benchmark evidence

- Historical completed run `2addafd5`, documented in `README.md`: TraceIQ **8/11** versus baseline **6/11** for both top-1 and top-3. The documented evidence validity was **95% vs. 84%**, and mean duration **4.3 s vs. 4.5 s**. Its raw rows were unavailable in this checkout’s demo database and results directory.
- The demo database contains interrupted run `1c68d7dd`, with six visible/exportable rows across three paired scenarios. Each pair shared a snapshot and model. Four rows completed and two were inconclusive. Recomputed scores, reference counts, durations, diagnostic counts, tokens, and costs matched the persisted rows. This partial run is excluded from the completed comparison. Ground truth is read by the scoring layer after inference. No full benchmark ran during verification.

## Start, stop, and URLs

```bash
cd /Users/sameerbarala/Desktop/TraceIQ-2
docker compose up -d --wait
docker compose ps
```

Run `docker compose stop` when finished. To rebuild TraceIQ after a source edit, run `docker compose up --build -d --wait traceiq-backend traceiq-frontend`. Open **TraceIQ** at http://127.0.0.1:5173 and **ShopIQ** at http://127.0.0.1:8080.

## Fault commands and 10-minute demo

From the repository root, run `./fault-lab/scripts/fault.sh orders 2` for a healthy baseline and `./fault-lab/scripts/fault.sh orders 3` after injecting one fault. Restore after separate recovery approval.

| Fault | Inject | Restore |
| --- | --- | --- |
| F05 | `./fault-lab/scripts/fault.sh F05` | **Perform approved recovery** in TraceIQ or `./fault-lab/scripts/fault.sh clear` |
| F06 | `./fault-lab/scripts/fault.sh F06` | `./fault-lab/scripts/fault.sh restore-orders`, then `docker compose up -d --wait shopiq-orders` |
| F07 | `./fault-lab/scripts/fault.sh F07` | **Perform approved recovery** in TraceIQ or `./fault-lab/scripts/fault.sh clear` |

Take 1 minute for a paid checkout, 2 for F05 and dashboard disruption, 3 for investigation and evidence, 3 for confirmation, approval, restoration and verification, and 1 for the report and audit. Use the stored F06/F07 findings as time allows.

Only `ROUND2_FINAL_STATUS.md` and `IMPLEMENTATION_STATUS.md` changed during this verification.
