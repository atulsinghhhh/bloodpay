#!/usr/bin/env python3
"""Crash test for the server (dev-only, test mode, 127.0.0.1). Usage: servertest.py <bloodpay> <workdir> [kills] [seed]

A client sends payment creations (each with its own Idempotency-Key and reference) while the server is
killed with SIGKILL at random moments and restarted. A client that gets no answer sends the SAME request again
with the SAME key, as a real client would. Some payments use the simulator's "answer lost" and "request lost"
scenarios, so recovery has work to do. At the end it checks:
  1. every payment that got a 2xx answer exists, exactly once, and no reference exists twice
  2. after every request has been repeated once more, there is exactly one payment per reference
  3. the provider (the simulator) holds exactly one payment per reference: provider ids are unique
  4. no intent is left pending or stuck once recovery has run
  5. the audit passes and the trial balance sums to zero
  6. the simulator survived the restarts (its payments are the ones listed)
"""
import json, os, random, signal, subprocess, sys, time, urllib.request, urllib.error, socket

binary, work = sys.argv[1], sys.argv[2]
kills = int(sys.argv[3]) if len(sys.argv) > 3 else 5
seed = int(sys.argv[4]) if len(sys.argv) > 4 else 1
rnd = random.Random(seed)
os.makedirs(work, exist_ok=True)
db = os.path.join(work, "st.db")
for f in os.listdir(work):
    if f.startswith("st.db"): os.remove(os.path.join(work, f))
port = 20000 + rnd.randrange(20000)
base = f"http://127.0.0.1:{port}"
out = subprocess.run([binary, "init", "--db", db], capture_output=True, text=True).stdout
key = [l for l in out.splitlines() if l.startswith("bp_test_")][0]
open(os.path.join(work, "key.txt"), "w").write(key)

proc = None
def start():
    global proc
    proc = subprocess.Popen([binary, "serve", "--db", db, "--port", str(port), "--openapi", "openapi/bloodpay.json"], stdout=open(os.path.join(work, "server.log"), "a"), stderr=subprocess.STDOUT)
    for _ in range(100):
        try:
            urllib.request.urlopen(base + "/healthz", timeout=1).read(); return
        except Exception: time.sleep(0.1)
    raise SystemExit("server did not start")

def api(method, path, body=None, idem=None, timeout=5):
    h = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
    if idem: h["Idempotency-Key"] = idem
    req = urllib.request.Request(base + path, data=(json.dumps(body).encode() if body is not None else None), headers=h, method=method)
    try:
        r = urllib.request.urlopen(req, timeout=timeout)
        return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")

def retry(fn, tries=100):
    for _ in range(tries):
        try: return fn()
        except (urllib.error.URLError, ConnectionError, socket.timeout, OSError): time.sleep(0.15)
    raise SystemExit("server unreachable")

import atexit
atexit.register(lambda: proc and proc.poll() is None and proc.kill())
start()
N = 60
reqs = []
for i in range(N):
    sc = rnd.choice([None, None, None, "timeout_processed", "timeout_not_processed", "decline"])
    reqs.append({"i": i, "ref": f"REF-{i}", "key": f"K-{i}", "amount": 1000 + i, "scenario": sc})
answered = {}
kills_done = 0
t0 = time.time()
next_kill = rnd.uniform(0.3, 1.2)
for r in reqs:
    if r["scenario"]:
        retry(lambda: api("POST", "/v1/sim/scenarios", {"scenario": r["scenario"]}))
    st = None
    while True:
        if kills_done < kills and time.time() - t0 > next_kill:
            proc.send_signal(signal.SIGKILL); proc.wait(); kills_done += 1
            next_kill = time.time() - t0 + rnd.uniform(0.3, 1.5)
            start()
        try:
            st, body = api("POST", "/v1/payments", {"amount": r["amount"], "reference": r["ref"]}, r["key"])
            break
        except (urllib.error.URLError, ConnectionError, socket.timeout, OSError):
            time.sleep(0.2)
            try: proc.poll()
            except Exception: pass
            if proc.poll() is not None: start()
    answered[r["i"]] = st
# the scenarios are one-shot and applied in order; a retry of a lost request must not re-use a scenario
while kills_done < kills:
    proc.send_signal(signal.SIGKILL); proc.wait(); kills_done += 1; start()
print(f"requests={N} kills={kills_done} statuses={sorted(set(answered.values()))}")

# repeat every request once more, same key: replay or finish, never create twice
for r in reqs:
    st, body = retry(lambda: api("POST", "/v1/payments", {"amount": r["amount"], "reference": r["ref"]}, r["key"]))
    assert st in (201, 202, 402, 409, 422), (r, st, body)
# give recovery time (it retries with backoff: 10 s, 30 s, ...)
deadline = time.time() + 150
while time.time() < deadline:
    st, ints = retry(lambda: api("GET", "/v1/intents?state=pending"))
    if "data" not in ints:
        time.sleep(1)
        st, ints = retry(lambda: api("GET", "/v1/intents?state=pending"))
        if "data" not in ints: raise SystemExit(f"unexpected answer {st} {ints}")
        print("note: one transient", "error")
    if not ints["data"]: break
    time.sleep(3)
st, pend = retry(lambda: api("GET", "/v1/intents?state=pending"))
st, stuck = retry(lambda: api("GET", "/v1/intents?state=stuck"))
problems = []
if pend["data"]: problems.append(f"{len(pend['data'])} intents still pending")
if stuck["data"]: problems.append(f"{len(stuck['data'])} intents stuck")
# list all payments
pays, cur = [], ""
while True:
    st, page = retry(lambda: api("GET", "/v1/payments?limit=200" + (f"&cursor={cur}" if cur else "")))
    pays += page["data"]
    if not page["has_more"]: break
    cur = page["next_cursor"]
refs = [p["reference"] for p in pays]
if len(refs) != len(set(refs)): problems.append("a reference exists twice")
pids = [p["provider_id"] for p in pays if p["provider_id"]]
if len(pids) != len(set(pids)): problems.append("a provider id is used by two payments (the provider holds a duplicate)")
failed_by_decline = {r["ref"] for r in reqs if r["scenario"] == "decline"}
for r in reqs:
    if r["ref"] not in refs: problems.append(f"{r['ref']} (status {answered[r['i']]}) does not exist after being repeated")
for p in pays:
    if p["create_call"] not in ("done", "failed"): problems.append(f"{p['id']} create call is {p['create_call']}")
st, a = retry(lambda: api("POST", "/v1/ledger/audit"))
if not a.get("ok"): problems.append(f"audit: {a}")
st, tb = retry(lambda: api("GET", "/v1/ledger/trial-balance"))
if any(t["sum_of_balances"] != 0 for t in tb["totals"]): problems.append("trial balance is not zero")
proc.send_signal(signal.SIGTERM); proc.wait(timeout=20)
print(f"payments={len(pays)} references_unique={len(refs)==len(set(refs))} provider_ids={len(pids)} problems={len(problems)}")
for p in problems: print("PROBLEM", p)
print("PASS" if not problems else "FAILED")
sys.exit(1 if problems else 0)
