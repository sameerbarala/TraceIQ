#!/usr/bin/env python3
"""Host-side benchmark driver (stdlib only). Run from the TraceIQ/ directory while the stack is up:

    python3 scripts/evaluate.py                 # all 11 scenarios incl. container stops (F01/F04/F06)
    python3 scripts/evaluate.py --no-host       # only lab-API scenarios + healthy baseline
    python3 scripts/evaluate.py --scenarios F03,F05 --seed 42

It logs in with BOOTSTRAP_ADMIN_* from .env, starts POST /api/evaluation/run, executes the requested host
command (./fault-lab/scripts/fault.sh ...) whenever the benchmark pauses for one, acknowledges it, and writes the
exported results to evaluation/results/. Results are whatever the real model produced; nothing is fabricated."""
from __future__ import annotations

import argparse
import http.cookiejar
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ALLOWED = {"./fault-lab/scripts/fault.sh F01", "./fault-lab/scripts/fault.sh F04", "./fault-lab/scripts/fault.sh F06",
           "./fault-lab/scripts/fault.sh reset"}


def env() -> dict:
    out = {}
    with open(os.path.join(ROOT, ".env")) as fh:
        for line in fh:
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.rstrip("\n").split("=", 1)
                out[k.strip()] = v.strip()
    return out


class Client:
    def __init__(self, base: str) -> None:
        self.base = base
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        self.csrf = ""

    def call(self, method: str, path: str, body=None):
        req = urllib.request.Request(self.base + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"content-type": "application/json", "x-csrf-token": self.csrf})
        try:
            with self.opener.open(req, timeout=60) as r:
                return json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            sys.exit(f"{method} {path} failed: {e.code} {e.read().decode()[:300]}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default=None, help="TraceIQ API base (default http://127.0.0.1:$TRACEIQ_API_PORT)")
    ap.add_argument("--scenarios", default="", help="comma-separated IDs (default: all)")
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--no-host", action="store_true", help="skip F01/F04/F06 container-stop scenarios")
    a = ap.parse_args()
    e = env()
    c = Client(a.api or f"http://127.0.0.1:{e.get('TRACEIQ_API_PORT', '8000')}")
    me = c.call("POST", "/api/auth/login", {"email": e["BOOTSTRAP_ADMIN_EMAIL"], "password": e["BOOTSTRAP_ADMIN_PASSWORD"]})
    c.csrf = me["csrf_token"]
    body = {"include_host_scenarios": not a.no_host}
    if a.scenarios:
        body["scenario_ids"] = a.scenarios.split(",")
    if a.seed is not None:
        body["seed"] = a.seed
    run = c.call("POST", "/api/evaluation/run", body)
    rid = run["id"]
    print(f"benchmark {rid} started (seed {run['order_seed']})")
    last = None
    while True:
        time.sleep(3)
        d = c.call("GET", f"/api/evaluation/runs/{rid}")["evaluation_run"]
        p = d["progress"] or {}
        msg = f"{d['status']}: done {len(p.get('done', []))}/{len(p.get('order', d['scenario_ids']))} current={p.get('current')}"
        if msg != last:
            print(msg)
            last = msg
        w = p.get("awaiting_host")
        if w:
            cmd = w["command"]
            if cmd not in ALLOWED:
                sys.exit(f"refusing unexpected command: {cmd}")
            print(f"  host action for {w['scenario_id']} ({w['action']}): {cmd}")
            ok = subprocess.run(cmd.split(), cwd=ROOT).returncode == 0
            c.call("POST", f"/api/evaluation/runs/{rid}/host-ack", {"scenario_id": w["scenario_id"], "action": w["action"], "success": ok})
        if d["status"] in ("completed", "failed", "cancelled"):
            break
    doc = c.call("GET", f"/api/evaluation/runs/{rid}")
    path = os.path.join(ROOT, "evaluation", "results", f"benchmark-{rid[:8]}.json")
    with open(path, "w") as fh:
        json.dump(doc, fh, indent=2)
    print(json.dumps(doc["evaluation_run"]["summary"], indent=2))
    print(f"saved {path}")


if __name__ == "__main__":
    main()
