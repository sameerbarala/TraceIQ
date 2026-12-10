# Human review and safe recovery
State machine: `backend/app/recovery/service.py` (`TRANSITIONS`), enforced server-side; invalid transitions → HTTP 409.

1. Investigation finishes → `awaiting_review` (or `inconclusive` / `failed` / `cancelled`; never silently successful).
2. Engineer decides: **confirm** (select hypothesis) → `diagnosis_confirmed`; **correct** (component + category) →
   `diagnosis_corrected`; **reject** → `diagnosis_rejected`; **stop** → `cancelled`. Correct/reject may start a bounded
   re-investigation (max 5 runs/incident) with the engineer's feedback in the prompt.
3. A deterministic recommendation (`app/recovery/templates.py`) is created → `recovery_approval_pending`. It carries a
   SHA-256 `recommendation_hash`; a newer recommendation supersedes older ones.
4. **Approve** or **block** must echo the hash (stale view → 409). Approval only records authorization.
5. An authorized human performs the action: a lab operation via *Perform approved lab recovery* (refused unless status
   is approved and hash matches) or a host command shown in the UI.
6. **Verify**: fresh health checks, DB probe, 5 live checkouts, current 5xx rate → `resolved` or `recovery_unsuccessful`.
   Approval alone never resolves an incident.

Every decision stores user, time, decision, run/recovery and comment, and is written to the audit log.
Emergency lab resets are separate administrative interventions.
