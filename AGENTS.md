# AGENTS.md — instructions for coding agents

This repository is **TraceIQ** (CODERED'26, PS02 — AI Incident Investigation for Cloud-Native Systems).
The full rules live in `CLAUDE.md`; they apply equally to every agent. Summary:

1. Before editing, read `CLAUDE.md`, `IMPLEMENTATION_PLAN.md`, `IMPLEMENTATION_STATUS.md`.
2. Keep scope: root-cause localization with real telemetry, DER evidence ranking, real Gemini structured
   hypotheses, independent evidence validation, read-only diagnostics, human review, separate recovery approval,
   verification, reports and baseline evaluation.
3. Never fabricate telemetry, AI output, metrics, benchmarks or test results. Never hardcode diagnoses.
4. Never let ground truth (fault IDs, labels) reach the investigation engine or Gemini prompts.
5. No shell/SQL/network execution derived from model output; diagnostics are an allowlist.
6. Enforce permissions on the backend. Don't weaken auth to make tests pass. Don't delete tests.
7. No Docker socket in TraceIQ; container stop/start faults are host-side human scripts.
8. Secrets in `.env` only. `.env.example` documents every variable.
9. After each work unit, update `IMPLEMENTATION_STATUS.md` with what was done and what was actually verified.

Layout: `frontend/` (React), `backend/` (FastAPI), `shopiq/` (system under test), `observability/`,
`fault-lab/`, `evaluation/`, `tests/e2e/`, `scripts/`, `docs/`.
