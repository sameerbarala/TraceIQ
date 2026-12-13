#!/usr/bin/env bash
# Break and repair the ShopIQ test store from the Terminal. Run from the TraceIQ/ folder by an authorized person.
# TraceIQ itself has no Docker access and no button that breaks the store. Every command is listed in
# fault-lab/ERROR-COMMANDS.md. Quick list:
#   ./fault-lab/scripts/fault.sh F01 ... F10       start one break
#   ./fault-lab/scripts/fault.sh orders [N]        place N test orders (default 10) so the break shows up
#   ./fault-lab/scripts/fault.sh status            show what is broken right now
#   ./fault-lab/scripts/fault.sh clear             undo F02, F03, F05, F07, F08, F09, F10
#   ./fault-lab/scripts/fault.sh restore-db | restore-payment | restore-orders   undo F01, F04, F06
#   ./fault-lab/scripts/fault.sh reset             undo everything
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$PATH:$HOME/.docker/bin:/usr/local/bin"  # Docker Desktop CLI, even in a fresh Terminal
STORE="http://localhost:${SHOPIQ_PORT:-8080}"

# Send one of the predefined fault settings to a ShopIQ service. The call runs INSIDE that service's container,
# using its own LAB_TOKEN, so the token is never typed, printed or exposed on the host.
lab() {  # lab <payment|orders|gateway> <apply|reset|state> [json]
  docker compose exec -T "shopiq-$1" python - "$2" ${3:+"$3"} <<'PY'
import json, os, sys, urllib.request
action, body = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "{}")
get = action == "state"
req = urllib.request.Request(f"http://127.0.0.1:8000/internal/lab/{action}", data=None if get else body.encode(),
                             method="GET" if get else "POST",
                             headers={"x-lab-token": os.environ["LAB_TOKEN"], "content-type": "application/json"})
state = json.load(urllib.request.urlopen(req, timeout=15))
state = state.get("state", state)
on = {k: v for k, v in state.items() if v not in (None, 0, 0.0, False, "")}
print(", ".join(f"{k}={v}" for k, v in on.items()) or "no faults")
PY
}

running() { [ -n "$(docker compose ps -q --status running "shopiq-$1" 2>/dev/null)" ]; }

clear_app_faults() {
  for s in payment orders gateway; do
    if running "$s"; then printf "  %-8s " "$s:"; lab "$s" reset; else echo "  $s: not running (skipped)"; fi
  done
}

orders() {  # real checkouts through the store, like a customer pressing "Place order"
  local n="${1:-10}"; [[ "$n" =~ ^[0-9]+$ ]] && [ "$n" -ge 1 ] && [ "$n" -le 100 ] || { echo "orders: give a number from 1 to 100" >&2; exit 2; }
  echo "Placing $n test orders at $STORE (3 at a time)..."
  local out; out=$(mktemp)
  for i in $(seq 1 "$n"); do
    (curl -s -m 20 -o /dev/null -w "%{http_code} %{time_total}\n" -X POST "$STORE/api/checkout" \
      -H "content-type: application/json" -H "idempotency-key: terminal-$(date +%s)-$i-$$" \
      -d "{\"customer_name\":\"Terminal Test\",\"customer_email\":\"terminal.test@shopiq.test\",\"card_number\":\"4242424242424242\",\"items\":[{\"product_id\":$(( (i % 8) + 1 )),\"quantity\":1}]}" \
      || echo "000 0") >> "$out" &
    [ $(( i % 3 )) -eq 0 ] && wait
  done
  wait
  awk '{ if ($1=="200") ok++; else bad++; t+=$2 } END { printf "Result: %d paid, %d failed, average %.1f s per order\n", ok, bad, (NR? t/NR : 0) }' "$out"
  rm -f "$out"
}

case "${1:-}" in
  F01) docker compose stop shopiq-postgres ;;
  F02) lab payment apply '{"db_host_override":"shopiq-postgres-old"}' ;;
  F03) lab payment apply '{"db_bad_password":true}' ;;
  F04) docker compose stop shopiq-payment ;;
  F05) lab payment apply '{"error_rate":1.0}' ;;
  F06) docker compose stop shopiq-orders ;;
  F07) lab payment apply '{"latency_ms":7000}' ;;
  F08) lab orders apply '{"latency_ms":3000}' ;;
  F09) lab payment apply '{"db_sleep_ms":2500}'; lab orders apply '{"db_sleep_ms":2500}' ;;
  F10) lab payment apply '{"hold_connections":5}' ;;
  orders|traffic) orders "${2:-10}"; exit 0 ;;
  status)
    echo "Store parts:"
    for s in postgres payment orders gateway; do printf "  %-8s %s\n" "$s:" "$(running "$s" && echo running || echo STOPPED)"; done
    echo "Faults switched on:"
    for s in payment orders gateway; do
      if running "$s"; then printf "  %-8s " "$s:"; lab "$s" state; else echo "  $s: not running"; fi
    done
    exit 0 ;;
  clear) clear_app_faults ;;
  restore-db) docker compose start shopiq-postgres ;;
  restore-payment) docker compose start shopiq-payment ;;
  restore-orders) docker compose start shopiq-orders ;;
  reset)
    docker compose start shopiq-postgres shopiq-payment shopiq-orders shopiq-gateway
    echo "Waiting for the store to start..."; sleep 8
    clear_app_faults ;;
  *) echo "usage: $0 F01..F10 | orders [N] | status | clear | restore-db | restore-payment | restore-orders | reset" >&2
     echo "Every command is explained in fault-lab/ERROR-COMMANDS.md" >&2; exit 2 ;;
esac
echo "done: $1 at $(date '+%H:%M:%S')"
