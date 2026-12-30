# Phase 4 — Provider interface and simulator (Stage 1, step 4)

> WARNING: Blood is pre-alpha; its crypto and TLS are unaudited. BloodPay is for testing, learning and demos only.

Status: **DONE — see Result at the bottom.** Plan approved with six answers and extra conditions (recorded in D29-D37).

## Goal
One provider-neutral way to talk about payments (states, errors, events, the interface), plus a seeded fake provider with a controllable clock that can misbehave on purpose. Then show the Stage 1 exit criterion for the payment side: **a simulated payment, refund and dispute post the correct ledger entries, exactly once, and the audit passes.** No network, no real provider, no keys.

## Packages (dependencies point down only; `money` and `ledger` stay free of providers)
| Package | Depends on | Caps | Job |
|---|---|---|---|
| `providers` | `money` | none | payment model, state machine, shared errors, normalized events, the provider interface |
| `sim` | `providers`, `money` | none | the fake provider: seeded, controllable clock, scenarios, webhook delivery control |
| `payments` | `providers`, `ledger` (types only), `money` | none | pure accounting rules: provider event -> ledger postings (key + entries + memo) |

`providers` never sees `ledger`. `payments` returns postings as plain data; the caller applies them with `Ledger.post` or `Store.post`, so `payments` has no storage and tests can use the in-memory ledger. `sim` has no clock of its own: time is an input (SPEC rule 8).

## 1. `providers`
**Payment model.** id (provider's), our idempotency key, currency + amount (`money`), method (card, upi, netbanking), `authorized`, `captured`, `refunded` amounts, state, created/updated time.
**States (SPEC section 5):** created, pending, authorized, captured, failed, cancelled, partially_refunded, refunded.
**Allowed transitions (my proposal, please confirm):**
- created -> pending, authorized, captured (auto-capture), failed, cancelled
- pending -> authorized, captured, failed, cancelled
- authorized -> captured, cancelled, failed
- captured -> partially_refunded, refunded
- partially_refunded -> partially_refunded (another partial), refunded
- failed, cancelled, refunded: final. Everything else is refused.
One function `transition(from, event) -> new state or error`; nothing else may set a state. Tested exhaustively (every pair of the 8 states: 64 cases) and with a `verify` model check.
**Money rules inside the model (SPEC rules 4 and 5):** captured <= authorized (the rest is released); refunded <= captured, always, whatever the provider says; refund > 0; same currency throughout. A provider event that would break these is `Rejected`, never applied.
**Disputes** are NOT a payment state (the SPEC state list has none). A separate record on a captured payment: opened -> won | lost, with an amount. Decision for you below.
**Shared errors:** Declined, InsufficientFunds, InvalidRequest, AuthFailed, RateLimited, NotFound, Unavailable, DuplicateKeyDifferentInput, and **Timeout**. Each error carries `created_nothing: certain | unknown`. A timeout is `unknown` (the provider may have acted), which is exactly what the later failover rule needs: fail over only on `certain`.
**Interface (SPEC 4.4):** create payment, get payment, capture, refund, create checkout/payment link, parse webhook. Every write takes an idempotency key; time arrives as an argument. Written as a Blood `service` with `layer` implementations (the pattern `std.sim` itself uses), so `sim` now and Razorpay/Stripe in Phase 5 are drop-in. I will verify in step 1 that this fits (including `provide` in tests); if it does not, the fallback is a plain struct of functions, noted in NOTES.md.
**Normalized event:** provider event id (for de-duplication), kind (payment.authorized / captured / failed / cancelled, refund.succeeded / failed, dispute.opened / won / lost), payment id, amount, occurred_at.
**Applying events:** `apply(payment, event) -> Applied | Duplicate | Stale | Rejected(reason)`. Duplicates change nothing. Stale (an older fact arriving after a newer one, e.g. "pending" after "captured") changes nothing. An event that needs an earlier one (a refund before the capture arrived) is `Rejected(needs earlier event)` so the caller can retry later. Property: for any delivery order and any duplication of a valid event set, applying them (retrying the rejected ones) ends in the same final state.

## 2. `sim` (the fake provider)
- Implements the interface above in memory. Same key + same input returns the same answer; same key + different input is `DuplicateKeyDifferentInput` (real providers behave like this).
- **Seeded** (`std.rand` splitmix, as in the ledger tests): same seed + same calls = identical transcript, byte for byte.
- **Controllable clock:** `Sim.advance(duration)`; delayed outcomes and webhook delays use it. No real clock anywhere.
- **Scenarios** (chosen per payment by an explicit plan, by a seeded random mix, or by a magic amount, so tests can say exactly what they want): success; decline; insufficient funds; timeout where the request never arrived; timeout where it WAS processed but the response was lost; delayed success (pending, then captured after N ms); partial refunds; refund failure; dispute opened then won or lost.
- **Webhook delivery control:** the sim queues events; a test (or the seed) decides to deliver them on time, late, twice, or out of order. Events are plain bodies; real HMAC signatures belong to Phase 5/6 (the sim will carry a placeholder signature field so the interface shape is final).

## 3. `payments` (pure accounting rules)
Maps what happened to ledger entries; each posting has a deterministic idempotency key built from the provider event id (for example `pay:<id>:captured`), so delivering an event twice cannot move money twice (SPEC rule 3).
Proposed chart (accounts are created by the caller; codes are conventions):
- captured: debit `provider_clearing` (asset, debit-normal), credit `customer_funds` or `revenue` (credit-normal)
- refund succeeded: the reverse of that amount (a NEW transaction, never an edit)
- dispute lost: debit `chargebacks` (expense), credit `provider_clearing`; dispute won: no entries
- Fees, settlements and payouts are NOT modelled (Stage 4 reconciliation).
Failed, cancelled and merely authorized payments post nothing (authorization reserves nothing in the ledger; it is not money yet).

## 4. Tests (SPEC rules 1-5 and 8)
1. State machine: all 64 (from, to) pairs against the table; final states stay final; mutant tests (allow one illegal transition, drop the refund cap) must fail.
2. `verify` model check of the payment lifecycle including partial captures, partial refunds and disputes, with the real code conforming (as done for holds in Phase 2).
3. Property: random event streams (duplicated, reordered, with invalid events mixed in) never produce refunded > captured, never an illegal state, and converge to the same final state (the convergence property above).
4. Sim: each scenario produces exactly what it promises; determinism (same seed, identical transcript); different seeds differ; timeout cases are classified `unknown` and the "processed but response lost" case really did create the payment (retry with the same key finds it, no second payment).
5. Accounting, **Stage 1 exit demo:** simulate payment -> capture -> partial refund -> full refund, and another with a lost dispute; apply every posting to an in-memory ledger; assert exact balances, `Ledger.audit` passes, and delivering every webhook twice and in shuffled order moves money exactly once. Also run it through `ledger_store` on a real file with a restart in the middle.
6. No test uses the network or a real clock; `providers`, `sim`, `payments` are `caps: []`.

## 5. Order of work
1. Probe: service/layer pattern with a trivial provider, `provide` in a test (go/no-go on the interface style).
2. `providers`: model, transition table, errors, events, `apply`; exhaustive and model-check tests.
3. `sim`: scenarios, seeded RNG, clock, webhook queue; determinism and scenario tests.
4. `payments` + the exit demo (in-memory, then on `ledger_store`).
5. Mutants, docs (decisions D29+, NOTES.md), results. Then stop.

## 6. Not in this phase
Razorpay/Stripe clients, HTTP, TLS, signature verification (Phase 5), storing provider events and the outbox (Phase 6), routing and failover logic (only the `created_nothing` flag it needs), customers/billing/invoices, fees and settlement, the server, any change to `ledger` or `ledger_store`.

## 7. Decisions I need from you (my default first)
1. Add the pure `payments` accounting package now, so the Stage 1 exit demo (payment and refund post correct entries) is shown in this phase. Alternative: stop at the interface and simulator and do the posting rules later.
2. The transition table in section 1 (including auto-capture created -> captured and failing an authorized payment).
3. Disputes as a separate record, not a payment state.
4. Methods: card, upi, netbanking only (more later).
5. The simple chart of accounts above, with no fees yet.
6. Interface as a Blood `service` with layers (fallback: struct of functions) if the step 1 probe says it fits.

## Done when
`blood check`, `blood lint` (0 findings) and `blood test --skip-tag million` pass; the exit demo passes in memory and on a real store file; planted bugs in the state machine, refund cap and idempotent posting are caught; docs updated. Then I stop and report.


---

## Result (2026-12-30)

### Checks
| Check | Result |
|---|---|
| `blood check` / `blood lint` | ok / 0 findings |
| `blood test --skip-tag million` | 194 passed, 0 failed (money 29, upi 15, qr 9, ledger 71, ledger_store 14, providers 25, sim 17, payments 13, stage1demo 1) |
| Planted bugs | 14 of 14 caught (below) |
| Stage 1 exit demo, `blood run stage1demo.main -- <file> 2026 60` | 59 simulated payments, 352 duplicated and shuffled webhooks, a restart in the middle, every webhook redelivered: sales 68,500 = 68,500, refunds 5,500 = 5,500, chargebacks 600 = 600 (books vs provider); 97 postings applied, 62 replayed after the restart (0 duplicated money); audit of state + journal read from disk: true |

### Final payment transition table (18 allowed moves out of 64)
| from \ to | pending | authorized | captured | failed | cancelled | partially_refunded | refunded |
|---|---|---|---|---|---|---|---|
| created | yes | yes | yes (auto-capture) | yes | yes | no | no |
| pending | - | yes | yes | yes | yes | no | no |
| authorized | no | - | yes | yes | yes | no | no |
| captured | no | no | - | **no** | **no** | yes | yes |
| partially_refunded | no | no | no | **no** | **no** | yes (another partial) | yes |
| failed | no | yes, LATE SUCCESS only | yes, LATE SUCCESS only | - | no | no | no |
| cancelled | final | final | final | final | - | final | final |
| refunded | final | final | final | final | final | final | - |
Nothing ever goes back to created. Captured amount never exceeds authorized; refunded plus lost disputes plus open disputes never exceed captured. Checked: all 64 pairs against a second copy of the table, plus properties and a model of the rules after every random event.

### Chart of accounts (no fees; captured money is owed by the provider, not cash)
| Account code | Normal side | Meaning |
|---|---|---|
| `asset:provider_receivable:<provider>:<CUR>` | Debit | money the provider owes us (captured, not yet settled); settlement and fees (Phase 18) will move it to the bank |
| `income:sales:<CUR>` | Credit | what customers paid |
| `contra:refunds:<CUR>` | Debit | money refunded (reduces sales) |
| `expense:chargebacks:<CUR>` | Debit | disputes we lost |
Postings (always two entries, a NEW transaction each time, never an edit): captured: Dr receivable, Cr sales. Refund succeeded: Dr refunds, Cr receivable. Dispute lost: Dr chargebacks, Cr receivable. Authorized, pending, failed, cancelled, dispute opened or won post nothing.
Ledger keys (provider + payment + refund or dispute id, never the event id): `pay:<provider>:<payment>:capture`, `pay:<provider>:<payment>:refund:<refund>`, `pay:<provider>:<payment>:dispute:<dispute>:lost`. Two different events about the same refund give the same key; the same key with a different amount is refused by the ledger (`IdempotencyConflict`).

### Your conditions
- **Late success (failed then confirmed, common with UPI):** allowed ONLY on a provider-confirmation event (failed -> authorized or captured), applied, the payment flagged `late_success`, the outcome is `LateSuccess`, and `payments.handle` returns the posting AND a `review` note ("LATE SUCCESS: payment ... check the customer was not charged twice"). Never dropped. A success after CANCELLED, money later "failed", a refund over the captured amount and similar are `Conflict`: nothing is applied, a review note is returned. Duplicate and stale events change nothing.
- **Every operation in SPEC 4.4:** create payment, get payment, capture, refund, create checkout, parse webhook, plus `find_payment`; create, capture, refund and checkout take an idempotency key.
- **After an unknown timeout:** `find_payment(reference)` by OUR reference. None means the create never happened (retry with the same key is safe); Some means it did (retrying with the same key returns that payment, a NEW key would make a second one). For a refund of unknown outcome, `get_payment` lists succeeded refunds under our reference (the suite checks it). Tested in the shared suite and the simulator for both timeout kinds.
- **Shared suite:** `providers.run_all(Fixtures)` has 11 cases written only against the `Provider` service (idempotency, key reuse, lookup by reference, capture and refund limits, bad input, decline, both timeouts, checkout, webhook refusal). Razorpay and Stripe call it with their own `Fixtures` (decline amount, sample webhooks...). A case without its fixture is reported as skipped, never passed. Passes on the simulator, on two simulated providers in one program.
- **Two providers side by side:** shown working (D29).
- **Disputes:** separate minimal record (open, won, lost). Refunds + lost disputes (+ open disputes, which hold money) never exceed captured.
- **Methods:** card, upi, netbanking, wallet, other (unknown names parse to `other`).

### Planted bugs, all caught
Captured may become failed; refund cap removed; late success silently dropped; same refund counted per event; lost disputes left out of the cap; ledger key built from the event id; capture posting uses the requested amount; duplicate events post again; simulator: refund ignores the key, refund cap removed, capture over authorization, find_payment forgets, create ignores the key, webhook signature unchecked.

### Open problems and limits
1. `Provider` has no cancel/void operation (SPEC 4.4 lists none); `cancelled` arrives only as an event (expiry, abandonment). A merchant-initiated void needs adding before it matters.
2. Webhook signatures: the simulator uses a placeholder (`sim-v1`); real HMAC verification with a timestamp window is Phase 5/6. The wire format is the simulator's own; Razorpay and Stripe formats come with their clients.
3. `payments.Tracker` is in memory. Persisting events and the outbox is Phase 6. Until then the recovery path is `postings_for_state` (re-post everything a payment implies; the keys make repeats no-ops).
4. The interface is a Blood `service`, so a call uses `provide { <layer> } { ... }`. A router (Phase 24) wraps each call that way; the simulator's state lives in a `Worlds` store that outlives each `provide`. Real providers' layers will `need` the HTTP service.
5. Authorization expiry, multiple captures of one authorization, customers, fees and settlements are not modelled.
6. Everything ran only on macOS (the Linux check is already scheduled before Phase 9).
