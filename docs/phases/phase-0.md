# Phase 0 — Research and folder layout

> WARNING: Blood is pre-alpha; its crypto and TLS are unaudited. BloodPay is for testing, learning and demos only.

Toolchain probed: Blood 0.0.27, Apple clang 21 present. All checks below were run in a throwaway package, not in this repo.

## Capability check

| Need | Result | Evidence / package |
|---|---|---|
| HTTPS client | Available, unaudited | `http` + `http.tls` (needs caps Clock,Fs,Net,Process,Random,Scheduler + Grants for `tls.io`). Added OK; **no network call made yet**. |
| HMAC-SHA256/384/512 | Works | `crypto.hmac.sha256`. Needs a `crypto.Crypto` layer; on macOS only `crypto.Unaudited` (pure). Test with the known "key / quick brown fox" vector passed (`f7bc83f4…`). |
| Constant-time compare | Works | `std.crypto.ct_eq`, `ct_eq_fixed`. Passed in a test. |
| Storage transactions | Available, crash safety NOT yet verified | `bsqlite.Database.transaction`, `transaction_immediate`, WAL and checkpoint APIs. bsqlite ships its own crash/durability tests (`dst_cut_tests`, `durability_audit_tests`). Compiled; my probe stopped at a literal-typing nit. Tests use `provide { std.sys.MemFs }`. |
| Property tests, model checking | Available | `verify`: `property`, `check`, `Spec` with `conform`, `refine`, `campaign`, `liveness`, `walk`. Fits payment states and holds. |
| CSV | Available | `csv` |
| JSON | In `std` (`std.json`, per the skill; not probed) | verify in Phase 1 |
| QR codes | **Missing** | No package. Write our own encoder in `upi`; SVG output by hand. |
| PDF creation | **Missing** | `pdf` only reads, splits, merges, extracts text. Needs our own minimal PDF writer (Stage 3). |
| Exact decimals | Available, marked "early" | `decimal` (has `allocate` for ratio splits). Not in SPEC's package list, so I will not use it without your OK. |

## Language constraints that shape the design
- No `dyn`, no associated types, no generic trait methods. Provider interface = enum of providers or a `service` with one `layer` per provider (Razorpay, Stripe, Sim). Fits our plan.
- No imports: full paths. No `let mut`. No `Map.iter()`; use `for_each`/`fold`.
- Tests that use `?` or `provide` must be in `*_tests.blood`.
- Map/Set are unseeded; use `std.SecureMap` for untrusted keys (webhook payloads).

## Risks
1. QR encoder is real work (Reed-Solomon, masking). Stage 1 item 1 will take longer than a typical module.
2. Crash tests: I must confirm bsqlite durability by actually killing a process mid-write before trusting rule 6.
3. TLS/HTTPS untested; first real call comes with Razorpay/Stripe test mode.
4. Webhook signature code runs on the unaudited crypto layer. Acceptable for this project's label; stated in docs.

## Proposed folder layout

One package per module, grouped by a workspace. Dependencies point downward only, so `money` and `ledger` can never import `providers` or `server`.

```
BloodPay/
  SPEC.md  CLAUDE.md  NOTES.md  README.md
  workspace.blood              # members + pinned toolchain "0.0.27" + Grants
  docs/
    decisions.md
    architecture.md
    phases/phase-0.md ...
  pkg/
    money/        # no deps
    upi/          # -> money   (QR encoder lives here)
    ledger/       # -> money, bsqlite
    providers/    # -> money   (interface, shared states/errors, routing)
    providers_razorpay/   # -> providers, http.tls, crypto
    providers_stripe/     # -> providers, http.tls, crypto
    sim/          # -> providers, money   (seeded, controllable clock)
    events/       # -> ledger, crypto, bsqlite
    billing/      # -> ledger, money, events     (Stage 3)
    invoices/     # -> money, billing            (Stage 3, PDF writer)
    recon/        # -> ledger, csv               (Stage 4)
    splits/       # -> ledger, money             (Stage 4)
    risk/         # -> money                     (Stage 4)
  apps/
    server/       # -> all modules, http
    cli/          # bloodpay binary
    demo_shop/
  dashboard/      # assets/templates served by server
  testdata/
    recorded/     # recorded provider responses (no secrets)
  bench/
```

Each package: `package.blood`, `lib.blood`/files, `*_tests.blood`. Splitting providers into `providers_*` keeps `http`/`tls` out of everything else.

## Open questions for you
1. Approve the layout above (or change it)?
2. OK to write our own QR encoder and PDF writer in pure Blood (nothing else exists)?
3. OK to use the `decimal` package, or stay with plain `i64` minor units (my default)?
4. Stage 1 will use `crypto.Unaudited` on macOS. Fine?

## Next (Stage 1, step 1: Money and UPI)
Not started. Waiting for your OK.
