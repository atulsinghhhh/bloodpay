#!/usr/bin/env python3
"""Graceful shutdown test (dev-only, test mode, 127.0.0.1). Usage: shutdowntest.py <bloodpay> <workdir>

1. a request is IN FLIGHT (its body is only half sent) when SIGTERM arrives
2. new connections are refused from then on
3. the rest of the body arrives inside the drain time: the request gets its full answer (201, payment saved)
4. the process exits with code 0 and in time
5. the ledger reopens clean: the payment is there once and the audit passes
"""
import json, os, signal, socket, subprocess, sys, time, urllib.request, urllib.error

binary, work = sys.argv[1], sys.argv[2]
os.makedirs(work, exist_ok=True)
db = os.path.join(work, "sd.db")
for f in os.listdir(work):
    if f.startswith("sd.db"): os.remove(os.path.join(work, f))
port = 21000 + int(time.time()) % 15000
out = subprocess.run([binary, "init", "--db", db], capture_output=True, text=True).stdout
key = [l for l in out.splitlines() if l.startswith("bp_test_")][0]
base = f"http://127.0.0.1:{port}"
problems = []

def start():
    p = subprocess.Popen([binary, "serve", "--db", db, "--port", str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        try: urllib.request.urlopen(base + "/healthz", timeout=1).read(); return p
        except Exception: time.sleep(0.1)
    raise SystemExit("server did not start")

def api(method, path, body=None, idem=None):
    h = {"Authorization": "Bearer " + key, "Content-Type": "application/json"}
    if idem: h["Idempotency-Key"] = idem
    req = urllib.request.Request(base + path, data=(json.dumps(body).encode() if body is not None else None), headers=h, method=method)
    try:
        r = urllib.request.urlopen(req, timeout=10); return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")

proc = start()
body = json.dumps({"amount": 4200, "reference": "SHUTDOWN-1"}).encode()
s = socket.create_connection(("127.0.0.1", port))
head = (f"POST /v1/payments HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {key}\r\nIdempotency-Key: sd-1\r\n"
        f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n").encode()
s.sendall(head + body[:10])
time.sleep(0.5)
t0 = time.time()
proc.send_signal(signal.SIGTERM)
time.sleep(0.7)
try:
    c = socket.create_connection(("127.0.0.1", port), timeout=2)
    c.settimeout(2)
    c.sendall(b"GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
    got = c.recv(100)
    if got.startswith(b"HTTP/1.1 200"): problems.append("a NEW connection was served after SIGTERM")
    c.close()
except (ConnectionRefusedError, ConnectionResetError, socket.timeout, OSError):
    pass
s.sendall(body[10:])
s.settimeout(10)
resp = b""
try:
    while b"\r\n\r\n" not in resp or b"}" not in resp.split(b"\r\n\r\n", 1)[1]:
        d = s.recv(4096)
        if not d: break
        resp += d
except socket.timeout:
    problems.append("no answer for the in-flight request")
if not resp.startswith(b"HTTP/1.1 201"): problems.append(f"in-flight request answered {resp[:40]!r}")
try:
    rc = proc.wait(timeout=15)
    if rc != 0: problems.append(f"exit code {rc}")
except subprocess.TimeoutExpired:
    proc.kill(); problems.append("did not exit within 15 s")
took = time.time() - t0
# the ledger reopens clean, with the payment exactly once, and audits
proc2 = start()
st, pays = api("GET", "/v1/payments")
refs = [p["reference"] for p in pays["data"]]
if refs.count("SHUTDOWN-1") != 1: problems.append(f"the payment exists {refs.count('SHUTDOWN-1')} times")
st, a = api("POST", "/v1/ledger/audit")
if not a.get("ok"): problems.append(f"audit: {a}")
proc2.send_signal(signal.SIGTERM); proc2.wait(timeout=15)
print(f"exit after {took:.1f}s, problems={len(problems)}")
for p in problems: print("PROBLEM", p)
print("PASS" if not problems else "FAILED")
sys.exit(1 if problems else 0)
