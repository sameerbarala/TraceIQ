#!/bin/sh
# Creates a login role with no table privileges, used only by TraceIQ's "database availability" diagnostic (SELECT 1).
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v pw="$PROBE_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE traceiq_probe LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE', :'pw')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'traceiq_probe') \gexec
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM traceiq_probe;
SQL
