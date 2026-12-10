# Round 2 live demo guide (≈12 minutes)
Before the call: `docker compose up -d`, confirm *Settings → System status* shows Gemini configured and all
connectivity ok; Fault Lab → Emergency reset; `./fault-lab/scripts/fault.sh reset`.

1. Open http://localhost:5173 → *Judge demo login* (engineer account) — or admin for the lab.
2. Open http://localhost:8080, add a product, check out with 4242424242424242 → *Order confirmed*.
3. TraceIQ Dashboard / Service map: four components healthy.
4. Inject the PostgreSQL failure in a terminal: `./fault-lab/scripts/fault.sh F01` (real container stop).
5. ShopIQ checkout again → *Checkout failed (HTTP 502 …)*. Send 10 more via Fault Lab → *Send checkouts*.
6. Telemetry → Logs (level ERROR), Traces (errors only, open waterfall), Metrics (pg_up drops to 0).
7. Incidents → New incident: “Checkout requests are failing and customers are unable to complete payments.”, affected
   api-gateway, last 15 minutes → *Create and investigate*.
8. Watch the persisted stages; open Hypotheses, click evidence IDs, show validation status, uncertainty, tokens, model.
9. Diagnostic checks tab: DB availability probe result. Dependency graph tab: suspected component outlined.
10. Review → Confirm (or Correct if the result is wrong — show the real outcome).
11. Recovery card: show reason, risks, *Approve* vs *Block* (separate decision).
12. Operator restores: `./fault-lab/scripts/fault.sh restore-db`; click *Verify recovery now* → resolved.
13. Report page: download JSON / print.
14. Evaluation page: measured results if a benchmark was run; otherwise “Not evaluated”.
Extras: Block a recovery (incident stays `recovery_blocked`); stop Jaeger (`docker compose stop jaeger`) and
investigate to show “traces unavailable”; blank `GEMINI_API_KEY` to show an inconclusive run with the API error.
