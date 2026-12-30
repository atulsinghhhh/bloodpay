#!/usr/bin/env python3
"""A LOCAL, dev-only webhook receiver for tools/eventtest.sh (test mode, 127.0.0.1 only).

Checks BloodPay's signature header (HMAC-SHA256 over "<t>.<body>", fresh t) and answers 200,
except that it answers 500 to every 5th request to exercise retries. Every message it accepts is
appended to the log as the BloodPay-Event-Id (fsynced before the 200 is sent), so the test can tell
exactly what was delivered. Usage: eventreceiver.py <port> <logfile> <secret>
"""
import hashlib, hmac, http.server, os, sys, threading

port, logfile, secret = int(sys.argv[1]), sys.argv[2], sys.argv[3].encode()
lock = threading.Lock()
count = 0
log = os.open(logfile, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)

class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        global count
        body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
        sig = self.headers.get("BloodPay-Signature", "")
        parts = dict(p.split("=", 1) for p in sig.split(",") if "=" in p)
        want = hmac.new(secret, parts.get("t", "").encode() + b"." + body, hashlib.sha256).hexdigest()
        good = hmac.compare_digest(want, parts.get("v1", ""))
        with lock:
            count += 1
            n = count
        status = 200
        if not good:
            status = 400
        elif n % 5 == 0:
            status = 500
        if status == 200:
            with lock:
                os.write(log, (self.headers.get("BloodPay-Event-Id", "?") + "\n").encode())
                os.fsync(log)
        self.send_response(status)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *a):
        pass

http.server.ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
