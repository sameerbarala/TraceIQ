# Evaluation methodology

Code: `backend/app/evaluation/` (runner, scoring), CLI `scripts/evaluate.py`, UI page *Evaluation*.

## Approaches
* **A — single-prompt baseline**: same incident text, same frozen telemetry snapshot, same model and temperature. All
  snapshot candidates (max 150) in chronological order, one prompt, no DER, no diagnostics, no extra rounds.
* **B — TraceIQ**: DER selection, two engine-initiated read-only checks, structured hypotheses, validation, optional
  second round with model-suggested allowlisted checks.

Differences in information budget are intentional and disclosed: B can run live diagnostics and up to 2 Gemini calls;
calls, tokens and cost are reported for both.

## Procedure per scenario
reset lab → wait 80 s so the previous fault leaves Prometheus’ 1-minute rates → 10 healthy checkouts and a 60 s healthy
baseline → open the incident window → 30 s later inject fault (lab API, or host script acknowledged by an operator/CLI) → 15 real
checkouts → settle 20 s → create incident with a fixed, fault-agnostic text (“Checkout requests are failing or slow”,
affected `api-gateway`) → freeze one telemetry snapshot → run both approaches on it (order alternates per scenario;
scenario order shuffled with a recorded seed) → score → reset.
Scenarios: F01–F10 plus H00 (healthy, no fault). Ground truth (`evaluation/ground-truth/ground-truth.json`) is read only by
`app/evaluation/scoring.py`; a test asserts that scenario IDs do not appear in prompts.

## Metrics
| Metric | Definition |
|---|---|
| Top-1 / Top-3 accuracy | rank-1 / any of ranks 1–3 hypothesis matches ground truth (component ∈ accepted components **and** category equal) |
| Investigation time | `finished_at − started_at` of the run (snapshot collection excluded for both, since it is shared) |
| Evidence reference validity | valid supporting references / all supporting references (exists, in this run, in window, related component) |
| Evidence relevance | valid supporting references that are abnormal and concern a ground-truth component or its direct neighbour / valid references (deterministic rubric) |
| Diagnostic checks | checks per run |
| API calls, tokens | from Gemini `usage_metadata` |
| Estimated cost | recorded tokens × Google's published paid-tier price (`backend/app/gemini/pricing.py`, with source and date). For runs recorded before the table existed it was added later from their stored token counts. The team uses the free tier |
| Inconclusive / failed rate | run status |

Reference validity ≠ relevance ≠ causal correctness. Small samples (one run per scenario per benchmark) make results
indicative only. Failed and skipped runs are kept in the results.

Additional behaviours (missing logs/metrics/traces, Gemini failures, invalid evidence IDs, contradictory evidence,
recovery-approval bypass) are covered by automated tests in `backend/tests/test_engine.py` with a labelled test double.
