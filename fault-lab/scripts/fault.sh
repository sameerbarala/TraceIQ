#!/usr/bin/env bash
# Host-side fault script for scenarios that genuinely stop containers. Run from the TraceIQ/ directory
# by an authorized human. TraceIQ itself never gets Docker access.
#   ./fault-lab/scripts/fault.sh F01|F04|F06     inject
#   ./fault-lab/scripts/fault.sh restore-db|restore-payment|restore-orders   targeted recovery
#   ./fault-lab/scripts/fault.sh reset           start every ShopIQ container again
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-}" in
  F01) docker compose stop shopiq-postgres ;;
  F04) docker compose stop shopiq-payment ;;
  F06) docker compose stop shopiq-orders ;;
  restore-db) docker compose start shopiq-postgres ;;
  restore-payment) docker compose start shopiq-payment ;;
  restore-orders) docker compose start shopiq-orders ;;
  reset) docker compose start shopiq-postgres shopiq-payment shopiq-orders shopiq-gateway ;;
  *) echo "usage: $0 F01|F04|F06|restore-db|restore-payment|restore-orders|reset" >&2; exit 2 ;;
esac
echo "done: $1 at $(date -u +%FT%TZ)"
