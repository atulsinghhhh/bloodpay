# BloodPay

> **WARNING: test mode only.** Blood is pre-alpha and its cryptography and TLS are unaudited. BloodPay is for **testing, learning and demos only**. Do not use it with real money, real customers or live provider keys.

BloodPay is a payments toolkit for the [Blood](https://github.com/anomalyco/blood) language: exact money arithmetic, a double-entry ledger that survives crashes, a provider interface, and a payment simulator you can break on purpose. The long-term vision (billing, invoices, reconciliation, a server and dashboard) is in [SPEC.md](SPEC.md). Only the foundation is built so far.

## Test mode only

- Live mode is **locked by design** (SPEC section 7, rules 9 and 10). It stays locked until every item in [docs/live-readiness.md](docs/live-readiness.md) is closed with evidence and the owner signs off.
- The code is meant to refuse live keys (`rzp_live_`, `sk_live_`, `rk_live_`). Never put a live key anywhere near this project.
- Never put card numbers, CVVs, UPI PINs or bank passwords in anything here. BloodPay does not collect or store them.
- Provider test keys, once the provider clients exist, are read from environment variables. Never paste keys into code, config files or chat.

## What works today

Stage 1 (Foundation), phases 0 to 4, each built as a separate package under `pkg/`:

| Package | What it does |
|---|---|
| `money` | Integer minor units plus a currency code. Checked arithmetic, seven rounding modes, splitting an amount by ratio without losing a paisa, formatting. No floating point. |
| `upi` | Build, parse and validate `upi://pay` links. QR codes as SVG and terminal text (QR encoder in `qr`, vendored from `adonm/blood-qr`, see D8). |
| `ledger` | In-memory double-entry core: accounts, balanced transactions, reversals, idempotency keys, two-phase holds (post, void, expire). Pure: no disk, no network. |
| `ledger_store` | Durable ledger on SQLite (`bsqlite`): append-only hash-chained journal, one writer per file, recovery after a crash, crash tests. |
| `providers` | One interface over payment providers, shared payment states with allowed transitions only, and a shared conformance suite every provider must pass. |
| `sim` | A fake provider with a controllable clock and seeded failure scenarios (decline, timeout, delayed success, duplicate and out-of-order webhooks, refunds, disputes). Every run is repeatable from its seed. |
| `payments` | Applies provider events to payments and posts them to the ledger, idempotently, even when events arrive duplicated or out of order. Suspicious events are flagged for review, never silently applied. |

Design choices and their reasons are in [docs/decisions.md](docs/decisions.md). Each phase has a plan in [docs/phases/](docs/phases/).

## What does NOT work yet

- **No real provider clients.** Razorpay and Stripe test-mode clients (phase 5) are planned, not written. Only the simulator exists.
- No events/outbox, billing, invoices, reconciliation, marketplace splits, risk rules, HTTP server, dashboard or CLI.
- **TLS certificate verification is not yet proven.** An earlier check was inconclusive; a local gate (`tools/tlsgate.sh`) is the first step of phase 5, before any provider call.
- Only run on macOS (Darwin, Blood 0.0.27). Linux is untested; see [NOTES.md](NOTES.md) for known risks.
- Known gaps in Blood itself (no audited crypto on macOS, no PDF writer) are logged in [NOTES.md](NOTES.md).

## Requirements

- Blood **0.0.27** (pinned in `workspace.blood`), installed at `~/.blood/bin`. The installer does not always put it on your `PATH`. If you see `command not found: blood`, run this once per terminal (or add it to `~/.zshrc`):

  ```sh
  export PATH="$HOME/.blood/bin:$PATH"
  ```

- macOS for the independent QR scan check (needs `swift`).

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
```

Unit tests use no network and no real clock (SPEC rule 8).

## Run the demo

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
