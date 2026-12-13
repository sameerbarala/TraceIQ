"""Deterministic, human-readable recovery recommendations keyed by normalized (component, category).
Recommendations are advice for a human operator; nothing here executes infrastructure changes."""
from __future__ import annotations

HOST = "host-side (run in the TraceIQ/ directory by an authorized operator)"
LAB = "After approval, press 'Perform approved recovery' on this case (or run ./fault-lab/scripts/fault.sh clear on the host)"

TEMPLATES: dict[tuple[str, str], dict] = {
    ("postgresql", "unavailable"): dict(
        action="Restart / start the PostgreSQL database container and confirm it accepts connections.",
        expected="Payment and order services reconnect; checkout succeeds; pg_up returns 1.",
        risks="In-flight orders may remain 'pending'; verify no data loss after restart.",
        operator=f"{HOST}: ./fault-lab/scripts/fault.sh restore-db", lab_op=None),
    ("postgresql", "latency"): dict(
        action="Remove the source of slow database operations (long-running queries / injected delay) on the DB path.",
        expected="DB p95 latency and checkout latency return to baseline.",
        risks="Killing queries can abort in-progress transactions.",
        operator=f"{LAB}: clear database-operation delay", lab_op="clear_db_latency"),
    ("postgresql", "resource_exhaustion"): dict(
        action="Release leaked/held database connections in the payment service pool and restore pool capacity.",
        expected="Connection acquire timeouts stop; checkout succeeds.",
        risks="Releasing connections aborts the work they hold.",
        operator=f"{LAB}: release held connections (payment-service)", lab_op="release_connections"),
    ("payment-service", "unavailable"): dict(
        action="Start the payment service container and confirm its health endpoint responds.",
        expected="Order service payment calls succeed; checkout succeeds.",
        risks="Low; duplicate payments are prevented by idempotency keys.",
        operator=f"{HOST}: ./fault-lab/scripts/fault.sh restore-payment", lab_op=None),
    ("payment-service", "application_error"): dict(
        action="Roll back / disable the faulty payment processing path that raises internal errors.",
        expected="Payment 5xx rate drops to 0; checkout succeeds.",
        risks="Rollback may revert other recent payment changes.",
        operator=f"{LAB}: clear payment application error", lab_op="clear_app_errors:payment"),
    ("payment-service", "latency"): dict(
        action="Remove the cause of slow payment responses (degraded dependency or injected delay).",
        expected="Payment latency below order-service timeout (5 s); checkout succeeds.",
        risks="Low.", operator=f"{LAB}: clear payment latency", lab_op="clear_latency:payment"),
    ("payment-service", "connection_configuration"): dict(
        action="Restore the payment service database host configuration to the correct value and reconnect.",
        expected="DNS resolution succeeds; payment inserts succeed.",
        risks="Misapplied config could point at the wrong database.",
        operator=f"{LAB}: restore payment DB configuration", lab_op="restore_db_config:payment"),
    ("payment-service", "authentication_failure"): dict(
        action="Restore the correct database credentials for the payment service and reconnect.",
        expected="PostgreSQL authentication succeeds; payments persist.",
        risks="Credential rotation must be coordinated with the database.",
        operator=f"{LAB}: restore payment DB configuration", lab_op="restore_db_config:payment"),
    ("order-service", "unavailable"): dict(
        action="Start the order service container and confirm its health endpoint responds.",
        expected="Gateway no longer returns 503; checkout succeeds.",
        risks="Low.", operator=f"{HOST}: ./fault-lab/scripts/fault.sh restore-orders", lab_op=None),
    ("order-service", "latency"): dict(
        action="Remove the cause of slow order processing.",
        expected="Gateway checkout latency returns to baseline.",
        risks="Low.", operator=f"{LAB}: clear order latency", lab_op="clear_latency:orders"),
    ("order-service", "application_error"): dict(
        action="Roll back / disable the faulty order processing path.",
        expected="Order service 5xx rate drops to 0.", risks="Rollback may revert other changes.",
        operator=f"{LAB}: clear order application error", lab_op="clear_app_errors:orders"),
}
# DB-side naming of config/auth faults maps to the payment service's connection settings
TEMPLATES[("postgresql", "authentication_failure")] = TEMPLATES[("payment-service", "authentication_failure")]
TEMPLATES[("postgresql", "connection_configuration")] = TEMPLATES[("payment-service", "connection_configuration")]
TEMPLATES[("payment-service", "resource_exhaustion")] = TEMPLATES[("postgresql", "resource_exhaustion")]

GENERIC = dict(action="No predefined recovery for this diagnosis. Investigate manually and apply a reviewed change.",
               expected="Service behaviour returns to baseline.", risks="Unknown; manual change.",
               operator="Manual operator action outside TraceIQ.", lab_op=None)


def recommend(component: str, category: str) -> dict:
    return TEMPLATES.get((component, category), GENERIC)
