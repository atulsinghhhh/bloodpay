# BloodPay

> **WARNING: test mode only.** Blood is pre-alpha and its cryptography and TLS are unaudited. BloodPay is for **testing, learning and demos only**. Do not use it with real money, real customers or live provider keys.

BloodPay is a payments toolkit for the [Blood](https://github.com/anomalyco/blood) language: exact money arithmetic, a double-entry ledger that survives crashes, a provider interface, and a payment simulator you can break on purpose. The long-term vision (billing, invoices, reconciliation, a server and dashboard) is in [SPEC.md](SPEC.md). Only the foundation is built so far.

> **The Razorpay and Stripe clients are verified OFFLINE ONLY.** They are tested against hand-written samples of the providers' documented request and response shapes (no key, no network). They have **never been run against either provider's test mode**, and no real provider response has been recorded yet. The only real traffic so far is a no-credentials request that gets HTTP 401 over verified TLS (`blood run livecheck.main -- probe`). A first live test-mode run (`blood run livecheck.main -- razorpay` / `stripe`, needs test keys, see [docs/provider-test-keys.md](docs/provider-test-keys.md)) is still to be done, and the list of provider details to confirm then is in [docs/phases/phase-5.md](docs/phases/phase-5.md) ("Deviations").

## Test mode only

- Live mode is **locked by design** (SPEC section 7, rules 9 and 10). It stays locked until every item in [docs/live-readiness.md](docs/live-readiness.md) is closed with evidence and the owner signs off.
- The code refuses live keys (`rzp_live_`, `sk_live_`, `rk_live_`) and accepts only recognised test keys; live mode cannot be switched on from any flag or config (`mode.LIVE_UNLOCKED`). Never put a live key anywhere near this project.
- Never put card numbers, CVVs, UPI PINs or bank passwords in anything here. BloodPay does not collect or store them.
- Provider test keys are read from environment variables only. Never paste keys into code, config files or chat.

## What works today

Stage 1 (Foundation), phases 0 to 5, the events package (Stage 2, step 6) and the server and CLI (step 7), each built as a separate package under `pkg/`:

| Package | What it does |
|---|---|
| `money` | Integer minor units plus a currency code. Checked arithmetic, seven rounding modes, splitting an amount by ratio without losing a paisa, formatting. No floating point. |
| `upi` | Build, parse and validate `upi://pay` links. QR codes as SVG and terminal text (QR encoder in `qr`, vendored from `adonm/blood-qr`, see D8). |
| `ledger` | In-memory double-entry core: accounts, balanced transactions, reversals, idempotency keys, two-phase holds (post, void, expire). Pure: no disk, no network. |
| `ledger_store` | Durable ledger on SQLite (`bsqlite`): append-only hash-chained journal, one writer per file, recovery after a crash, crash tests. |
| `providers` | One interface over payment providers, shared payment states with allowed transitions only, and a shared conformance suite every provider must pass. |
| `sim` | A fake provider with a controllable clock and seeded failure scenarios (decline, timeout, delayed success, duplicate and out-of-order webhooks, refunds, disputes). Every run is repeatable from its seed. |
| `mode` | Test or live. The one place that says live mode is locked; carried by the ledger, store file, payments, events and webhooks. |
| `webhooks` | Stripe and Razorpay webhook signature checks: raw body, constant time, timestamp tolerance where the provider sends one. |
| `provider_http` | HTTPS transport for provider clients (verified TLS, host allow-list, no redirects, safe retries) and a replay transport for tests. |
| `provider_stripe`, `provider_razorpay` | Test-mode clients for each provider. **Verified offline only** (see the note above). |
| `events` | Saves every inbound provider event, applies it to its payment and posts it to the ledger in ONE storage transaction (acknowledge the provider only after it returns); waiting events are bounded (ignored or stuck, never dropped); a review list; payment state is rebuilt on start-up from the saved steps; an outbox of signed outgoing webhooks with retries, backoff, dead letters and replay. Outgoing webhooks cannot reach internal addresses (see D58). **No HTTP server yet**: nothing calls it on a timer. |
| `server` | The local REST API (test mode, 127.0.0.1 only): payments, capture, cancel, refunds, ledger, events, reviews, dead letters, outgoing-webhook endpoints, API keys (hashed), Idempotency-Key, cursor pagination, one error shape, simulator controls, a summary for the dashboard, background jobs on a timer, graceful shutdown. Calls to a provider are saved BEFORE they are made and recovered after a crash. OpenAPI file in `openapi/`, checked against the routes. Only the simulator is reachable through it for now. |
| `payments` | Applies provider events to payments and posts them to the ledger, idempotently, even when events arrive duplicated or out of order. Suspicious events are flagged for review, never silently applied. |

Design choices and their reasons are in [docs/decisions.md](docs/decisions.md). Each phase has a plan in [docs/phases/](docs/phases/).

## What does NOT work yet

- **The Razorpay and Stripe clients exist but are verified offline only** (documented-shape samples; never run against a provider's test mode).
- No dashboard yet (the API is there), billing, invoices, reconciliation, marketplace splits or risk rules. Stripe and Razorpay are not reachable through the API yet (simulator only).
- TLS certificate verification is proven by a local gate (`tools/tlsgate.sh`: rejects self-signed, wrong-host, expired and unknown-CA certificates), but Blood's TLS and crypto are still unaudited.
- Developed on macOS (Darwin, Blood 0.0.27). The phase 4 code was also run on Linux by the owner (195 tests, the demo and a 20-round crash test passed); the full Linux check of everything (including the durability settings) is still planned before phase 9. See [NOTES.md](NOTES.md).
- Known gaps in Blood itself (no audited crypto on macOS, no PDF writer) are logged in [NOTES.md](NOTES.md).

## Requirements

- Blood **0.0.27** (pinned in `workspace.blood`), installed at `~/.blood/bin`. The installer does not always put it on your `PATH`. If you see `command not found: blood`, run this once per terminal (or add it to `~/.zshrc`):

  ```sh
  export PATH="$HOME/.blood/bin:$PATH"
  ```

- macOS for the independent QR scan check (needs `swift`).

## Run the server and try it

```sh
blood build bloodpay.main --release          # writes ./bloodpay
./bloodpay init --db bloodpay.db             # prints an admin API key ONCE (only its hash is stored)
export BLOODPAY_API_KEY=bp_test_...          # the key from the line above
./bloodpay serve --db bloodpay.db            # http://127.0.0.1:8787, test mode only; Ctrl-C stops it cleanly

# in a SECOND terminal: export the same key there too (each terminal has its own environment)
export BLOODPAY_API_KEY=bp_test_...
./bloodpay payments create --amount 49900 --reference ORD-1 --method upi
./bloodpay payments list
./bloodpay refund <payment id> --amount 10000
./bloodpay sim run --scenario decline        # the NEXT payment is declined
./bloodpay summary
./bloodpay upi --vpa kash@example --name Kash --amount 499
curl -s -H "Authorization: Bearer $BLOODPAY_API_KEY" http://127.0.0.1:8787/v1/openapi.json | head
```

The server also runs without building: `blood run bloodpay.main -- serve --db bloodpay.db`.

## Run the tests

```sh
blood test                          # everything
blood test --skip-tag million       # everything except the million-operation test
blood test --skip-tag slow          # quick loop
blood test money                    # one package
blood test ledger -k hold           # filter by test name
```

Stage 1 exit run (1,000,000 random ledger operations checked against an independent model, slow):

```sh
blood test ledger -k "1,000,000" --release
```

Other checks:

```sh
blood check      # type check
blood lint       # style and safety lints
tools/crashtest.sh 60            # kill -9 the ledger writer at random moments
tools/shutdowntest.sh            # SIGTERM while a request is in flight: the request finishes, exit 0, ledger clean
tools/servertest.sh              # kill -9 the SERVER while a client creates payments (about a minute; needs python3)
tools/eventtest.sh               # kill -9 the event writer and the outbox delivery (short run; pass a number of rounds for a longer one; needs python3)
```

Unit tests use no network and no real clock (SPEC rule 8).

## Dashboard and demo shop

One command builds a self-contained demo: its own database (`bloodpay-demo.db`, never your real one), 30 days of realistic sample payments, refunds, disputes, reviews and dead letters, and a one-time sign-in link that opens the dashboard.

```sh
blood build bloodpay.main --release       # writes ./bloodpay
./bloodpay demo                            # seeds sample data, starts the server, opens the dashboard
./bloodpay demo --reset                    # throw the sample data away and start again
./bloodpay demo --no-open --port 8801      # do not open a browser; choose the port
```

The dashboard is part of the same binary (no CDN, no external fonts). Overview, payments (with a detail drawer: timeline, ledger entries, refunds with confirmation, capture and cancel), ledger, events (with reviews and dead letters), simulator and a demo shop that really pays through the API. Test mode only. In the demo the simulator's webhooks are delivered automatically. The sign-in link exists only in demo mode; `bloodpay serve` never creates one and refuses a demo database.

| Overview | Payment detail | Demo shop |
|---|---|---|
| ![Overview](readme-shots/overview.png) | ![Payment detail](readme-shots/payment-detail.png) | ![Demo shop](readme-shots/demo-shop.png) |

Fonts shipped in the binary are under the SIL Open Font License; see `THIRD-PARTY-NOTICES.md`.

Stripe and Razorpay test mode: set `STRIPE_TEST_SECRET_KEY` / `STRIPE_TEST_WEBHOOK_SECRET` and `RAZORPAY_TEST_KEY_ID` / `RAZORPAY_TEST_KEY_SECRET` / `RAZORPAY_TEST_WEBHOOK_SECRET` in the environment before `bloodpay serve`. Webhooks arrive at `POST /webhooks/stripe` and `/webhooks/razorpay`. Live keys are refused. This is tested offline only (replayed responses, signed webhooks); no real call has been made.

## Run the Stage 1 demo

The Stage 1 demo drives simulated payments, refunds and disputes into a real durable ledger file. It "restarts" in the middle, delivers every webhook again (duplicated and shuffled), then checks the books against the provider.

```sh
blood run stage1demo.main -- /tmp/bloodpay-demo.db          # optional: [seed] [payments]
```

Expected last line: `RESULT: books match the provider exactly`. Use a fresh file path each time; a ledger file belongs to one process at a time.

QR codes, with an independent decode by macOS (not by our own code):

```sh
blood run qrdump.main > /tmp/dump.txt && swift tools/qrdump/decode.swift < /tmp/dump.txt
```

HTTPS smoke test (GETs `https://example.com/`; this does **not** prove certificate checking):

```sh
blood run tlscheck.main
```

## Layout

```
pkg/        the modules above (money and ledger never depend on providers or a server)
tools/      demo, crash tests, QR dump, TLS checks
docs/       decisions.md, live-readiness.md, phases/ (one plan per phase)
SPEC.md     vision, rules that must never break, roadmap
NOTES.md    Blood gaps, workarounds, time spent
CLAUDE.md   working rules for this project
```

## Rules that must never break

No floating point for money. Every ledger transaction balances. The same idempotency key never moves money twice. Refunds never exceed the captured amount. Payments only make allowed state changes. A crash leaves the ledger consistent. Secrets are never logged or committed. Unit tests use no network and no real clock. Test and live data never mix. Live mode stays locked. Full text: [SPEC.md](SPEC.md) section 7.
