# Round 2 demo guide (about 6 minutes, then questions)

Round 2 is an online call: you show the prototype, explain the method and defend the approach. Show one complete
investigation instead of every page.

## 15 minutes before the call
1. Open Docker Desktop, then run this in the `TraceIQ` folder:
   ```bash
   docker compose up -d
   ```
2. Open these tabs: TraceIQ http://localhost:5173 and the store http://localhost:8080.
3. Sign in as the **administrator** (`BOOTSTRAP_ADMIN_EMAIL` in `.env`). Keep a Terminal window open in the `TraceIQ` folder: every break starts there (`fault-lab/ERROR-COMMANDS.md`).
4. *Settings*: Gemini must show as reachable. In Terminal run `./fault-lab/scripts/fault.sh reset`.
5. Do one full practice run. Then wait two minutes, so the dashboard says "All services healthy".
6. Close `.env` and any window that shows a password or key before sharing your screen.

## The demo
| Time | Do this | Say this |
|---|---|---|
| 0:00 | Landing page. Wait two seconds: the database fails and the alarms spread. Click another service to break it. | "One broken service sets off alarms in every service above it. The engineer sees many alarms and one cause. TraceIQ finds where it began." |
| 0:40 | Store: buy something with the accepted card. Dashboard → *Recent orders*. | "This is a real running system: three services and a database. Nothing on this dashboard is typed in." |
| 1:20 | Terminal: `./fault-lab/scripts/fault.sh F05`, then `./fault-lab/scripts/fault.sh orders 10`. | "We break our own test system on purpose. The AI is never told which fault we chose." |
| 1:50 | *Dashboard*. The live traffic graph jumps up in red; wait for the disruption headline (up to 30 seconds). | "Three services raise an alarm. Which one is the cause?" |
| 2:10 | **Investigate this** → **Create and investigate**. | "It collects logs, metrics and traces, removes secrets, ranks the evidence using the service map, then asks Gemini." |
| 2:40 | Open the first hypothesis. Click two evidence numbers. | "Every claim points to a real log line, metric or trace. Our code checks each citation, and crosses out the ones that fail." |
| 3:30 | **Submit decision** (confirm), then **Approve recovery**. | "The AI only suggests. A person confirms the diagnosis, and approves the change as a separate decision. They can also block it." |
| 4:10 | **Perform approved recovery** → **Verify recovery now**. | "The case closes only after new checks pass." |
| 4:40 | *Evaluation*. | "With the same data and the same model, TraceIQ was right first time in 8 of 11 scenarios and one plain prompt in 6 of 11. Here are our misses too. It is one run each, so we call it a measurement, not proof." |
| 5:30 | *Incidents* → open case #38 (inconclusive). | "Here Gemini was unavailable. TraceIQ said so and did not invent an answer." |

Case #38 exists only in this laptop's database. On another machine, show any inconclusive case.

## If something goes wrong
| Problem | What to do |
|---|---|
| Gemini is busy or over its limit | Show the inconclusive result as the failure handling it is. Then open a finished case from *Incidents* and say it is from an earlier run. |
| The AI names the wrong cause | Choose *Correct* instead of *Confirm*. That is what the human review is for. |
| The dashboard stays healthy after the fault | Run `./fault-lab/scripts/fault.sh orders 10` again. A fault shows only when orders pass through. |
| A page does not load | Run `docker compose ps`, then `docker compose up -d`. |
| The internet fails | Have a screen recording of a practice run, and tell the judges it is a recording. |

## Questions to prepare for
- **How is this different from pasting logs into a chatbot?** TraceIQ picks evidence using the service map, checks every
  citation in code, runs its own read-only checks and can answer "inconclusive". The benchmark compares it with exactly
  that: one plain prompt.
- **What did you build yourselves?** The evidence ranking (`docs/evidence-ranking.md`), the citation checks, the approval
  flow, the Terminal fault script, the store and the benchmark. Gemini, Prometheus, Jaeger and the libraries are existing tools.
- **Where did it fail?** F02, F03 and F10. It named an accepted component each time, but the wrong failure type.
- **Can the AI damage the system?** No. It can only pick from a fixed list of read-only checks. It cannot run commands.
- **What if a log contains instructions for the AI?** Logs are treated as data, the reply must fit a fixed format, and no
  action is taken from it without a person.
- **What does it cost?** About $0.006 per incident in the benchmark, estimated at Google's paid price. We use the free tier.
- **Is it ready for production?** No. It is a prototype tested on one small system that we own.
- **What comes in Round 3?** Linking incidents to recent changes, grouping alerts, and repeated benchmark runs.

## Longer demo, if the judges ask
- Stop the real database with `./fault-lab/scripts/fault.sh F01`, investigate, and restore it with
  `./fault-lab/scripts/fault.sh restore-db`.
- Missing data: `docker compose stop jaeger`, investigate, and show "traces unavailable". Then `docker compose start jaeger`.
- *Block* a recovery instead of approving it: the system stays unchanged.
- Download the incident report as JSON, or print it.
