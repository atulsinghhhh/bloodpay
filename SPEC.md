# BloodPay — SPEC

## 1. Vision
BloodPay is the complete payments toolkit for the Blood language. Developers use one library and one small server to accept payments through many providers, keep an exact record of money, run subscriptions and invoices, and test every failure safely.

Who it's for: developers building apps in Blood who need payments, billing or a money ledger.

## 2. Safety label
Blood is pre-alpha and its cryptography and TLS are unaudited. BloodPay is for testing, learning and demos only.

- Put this warning at the top of the README, in the docs and in the dashboard.
- Refuse live provider keys (for example `rzp_live_`, `sk_live_`, `rk_live_`).
- Never collect or store card numbers, CVV, UPI PINs or bank passwords.

## 3. Shape of the product
Separate modules, each usable on its own:

- **money**: amounts, currencies, rounding, splitting.
- **upi**: UPI links and QR codes.
- **ledger**: double-entry accounting core.
- **providers**: one interface over Razorpay, Stripe and later others.
- **sim**: payment simulator.
- **events**: incoming webhooks and outgoing events.
- **billing**: plans, subscriptions, usage, discounts.
- **invoices**: invoices, tax, PDF.
- **recon**: reconciliation.
- **splits**: marketplace splits.
- **risk**: fraud rules.
- **server**: one binary exposing the modules over HTTP.
- **dashboard**: web UI served by the server.
- **cli**: command-line tool.

## 4. Modules

### 4.1 Money
Integer minor units plus ISO currency code. Checked arithmetic. Rounding modes. Split an amount by ratio without losing a paisa. Indian and international formatting.

### 4.2 UPI
Build, parse and validate `upi://pay` links (pa, pn, am, cu, tn, tr). QR output as SVG and terminal text.

### 4.3 Ledger (the core)
- Accounts, transactions and entries. Every transaction has two or more entries and balances to zero per currency.
- Append-only. Mistakes are fixed with a reversing transaction, never edits.
- Idempotency key on every write.
- Two-phase transfers: hold, then post or void, with expiry.
- Balances at any point in time. Optional "no negative balance" per account.
- Durable storage that survives a crash mid-write.

### 4.4 Providers
- One interface: create payment, get payment, capture, refund, create checkout or payment link, parse webhook.
- Razorpay and Stripe first, in test mode. Later Cashfree and PayPal.
- Map each provider's statuses and errors to shared ones.
- Routing rules (by currency, amount, method) and failover only when it is certain the first attempt created nothing.

### 4.5 Simulator
A fake provider with a controllable clock. Scenarios: success, decline, insufficient funds, timeout, delayed success, duplicate and out-of-order webhooks, partial refunds, disputes. Seeded so every run can be repeated.

### 4.6 Events
- Verify provider webhook signatures in constant time, with timestamp tolerance.
- Store each event once and process it idempotently, even if events arrive out of order.
- Outbox pattern: ledger change and outgoing event are saved together.
- Deliver signed outgoing webhooks with retries, backoff and a dead-letter list.

### 4.7 Billing
Customers, products, plans (monthly, yearly), trials, upgrades and downgrades with proration, usage-based charges, coupons, automatic retries for failed payments, cancellation.

### 4.8 Invoices and tax
Sequential invoice numbers, line items, credit notes. Indian GST (CGST+SGST or IGST) and a configurable flat tax. PDF output. Label tax logic as a demo, not tax advice.

### 4.9 Reconciliation
Import provider settlement reports and bank statements (CSV). Match against the ledger. Report missing, extra, mismatched and fee differences.

### 4.10 Marketplace splits
Split one payment between sellers and the platform by fixed amount or percentage. Reverse splits correctly on refunds.

### 4.11 Risk
Configurable rules: velocity limits, amount limits, block lists. Result is allow, review or block, with reasons.

### 4.12 Server, dashboard and CLI
- REST API with API keys for the local server, idempotency keys and pagination. Binds to 127.0.0.1 by default.
- Dashboard pages: overview (revenue, success rate, refunds), payments, ledger, subscriptions, invoices, events, reconciliation, simulator controls.
- Look: dark, background `#0B0B0C`, panels `#151517`, borders `#2A2A2E`, accent `#C8102E`, text `#F2EDED`, muted `#9A9A9F`, success `#3FB950`. Bold serif headings, tabular numbers.
- CLI for quick tasks, e.g. `bloodpay upi --vpa kash@example --name Kash --amount 499` and `bloodpay sim run --scenario duplicate-webhook`.
- A demo shop that uses the whole flow end to end.

## 5. Core data
Money, Account, LedgerTransaction, Entry, Hold, Customer, Payment, Refund, Dispute, ProviderEvent, OutgoingEvent, Product, Plan, Subscription, Invoice, InvoiceLine, Settlement, RiskRule, IdempotencyRecord.

Payment states: created, pending, authorized, captured, failed, cancelled, partially_refunded, refunded. Only allowed transitions are possible.

## 6. Tech stack
Blood with a pinned compiler version. Official packages where they exist: http, json, crypto, bsqlite or sql, csv, pdf, verify. No outside dependencies without asking.

## 7. Rules that must never break
1. No floating point for money.
2. Every ledger transaction balances. Total debits equal total credits.
3. The same idempotency key never moves money twice. Reusing a key with different input is an error.
4. Refunds never exceed the captured amount.
5. A payment never moves to a state that isn't allowed.
6. A crash at any point leaves the ledger consistent.
7. Secrets are never logged or committed.
8. Unit tests use no network and no real clock.
9. Test and live never mix: every key, config, payment, event and ledger carries a mode; data and webhooks of one mode are refused by the other; a ledger file belongs to exactly one mode.
10. Live mode stays locked: nothing accepts a live key or opens a live ledger until `docs/live-readiness.md` is complete and the owner turns it on in a later phase.

## 8. Testing
- Unit tests for every module.
- Property tests for money, ledger, splits and billing proration.
- Model checking with verify for payment states and holds, if it fits.
- Crash tests: stop during writes and check the ledger after restart.
- Recorded provider responses for client tests. Optional live test-mode calls only when I set test keys.

## 9. Roadmap (stop after every phase and wait for my OK)

### Stage 1: Foundation
Goal: a correct money core and working test payments.

0. **Research.** Check Blood support for HTTPS, HMAC, constant-time compare, storage transactions, QR, PDF and model checking. Propose the folder layout.
1. **Money and UPI.** Money type, rounding, splitting, formatting. UPI links and QR codes.
2. **Ledger in memory.** Accounts, balanced transactions, reversals, idempotency, holds. Property tests.
3. **Durable ledger.** Save to disk, recover after restart, crash tests.
4. **Provider interface and simulator.** Shared payment states, allowed transitions, seeded failure scenarios.
5. **Razorpay and Stripe.** Test-mode clients and signature checks.

Done when: a simulated payment and refund post correct ledger entries, and one million random ledger operations keep every rule.

### Stage 2: Platform
Goal: something developers can run, see and try.

6. **Events.** Verify and store incoming webhooks once, handle out-of-order events, outbox, signed outgoing webhooks with retries and a dead-letter list.
7. **Server API and CLI.** REST endpoints for payments, refunds, ledger and events. Local API keys, idempotency keys, pagination, OpenAPI description.
8. **Dashboard and demo shop.** Overview, payments, ledger, events and simulator pages. A demo shop with checkout.
9. **Benchmark and first release.** Measure ledger transactions per second, API latency, binary size and memory. Write docs and record a short demo.

Done when: the demo shop completes a payment, a refund and a failed payment end to end, and every rule in section 7 has a test.

### Stage 3: Billing
Goal: businesses can charge customers again and again.

10. **Customers and catalog.** Customers, products, prices in several currencies, monthly and yearly plans.
11. **Subscriptions.** Start, trial, renew, pause, resume, cancel now or at period end. Upgrades and downgrades with proration. Driven by the simulator clock in tests.
12. **Usage billing and discounts.** Record usage events once, add them up per period, tiered prices, percentage and fixed coupons with limits and expiry.
13. **Failed payment recovery.** Retry schedule, reminders as events, grace period, then cancel or pause.
14. **Tax.** Indian GST (CGST+SGST within a state, IGST across states), tax-inclusive and exclusive prices, configurable flat tax. Marked as demo only.
15. **Invoices.** Sequential numbers with no gaps or duplicates, drafts, finalizing, credit notes, PDF output, payment status.
16. **Billing dashboard and second release.** MRR, active subscriptions, churn, failed renewals, invoice list. Add a subscription flow to the demo shop.

Done when: a simulated year of subscriptions with upgrades, failures and refunds produces invoices that match the ledger exactly.

### Stage 4: Scale
Goal: handle many sellers, providers and payment problems.

17. **Reconciliation import.** Read provider settlement reports and bank statement CSVs with a column mapper.
18. **Matching.** Match by reference, then by amount and date. Report missing, extra, duplicate and fee differences. Post fees to the ledger. Add a reconciliation page.
19. **Marketplace splits.** Seller accounts, split rules by fixed amount or percentage, platform commission, correct reversal on partial refunds.
20. **Seller payouts (simulated).** Available and pending balances, payout schedule, payout holds, seller statements.
21. **Disputes.** Track chargebacks from opened to won or lost, hold and release funds in the ledger.
22. **Risk rules.** Velocity and amount limits, block and allow lists, allow/review/block with reasons, a review queue in the dashboard.
23. **More providers.** Add Cashfree and PayPal in test mode, with one shared test suite every provider must pass.
24. **Routing and failover.** Rules by currency, amount, method and success rate. Fail over only when the first provider itself REFUSED the request (an answer that says nothing was created). Never after a timeout or a lookup that found nothing: then retry the same key on the same provider.
25. **Teams and audit log.** Roles (owner, developer, viewer) and a record of who changed what.
26. **Third release.** Load test the full system, update docs and publish results.

Done when: a simulated marketplace with several sellers, two providers, refunds, a dispute and a payout reconciles to zero differences.

### Stage 5: Live mode (LOCKED)
Goal: real money, only after everything in `docs/live-readiness.md` is done and signed off. Until then live mode cannot be turned on: the code refuses live keys and a `Mode::Live` ledger, events or config.

27. **Readiness gate.** Every item in `docs/live-readiness.md` is closed with evidence (audited cryptography and TLS, an outside security review, secret storage and key rotation, backups and restore drills, monitoring and alerting, Linux production build, and the legal and provider requirements for India). The owner signs the checklist.
28. **Live mode switch.** Add the one code path that accepts `Mode::Live`, behind the gate, with separate keys, separate ledger files, separate webhook secrets and a different database path from test mode. Test and live data never mix (rule 9).
29. **Pilot.** One real merchant account, tiny amounts, reconciled daily by hand, kill switch ready. Then widen.

Done when: a real, small payment and refund go through live mode and reconcile exactly with the provider's settlement report, with the checklist still green.

### Later ideas (not planned yet)
SDKs for other languages, a hosted checkout page, multi-currency conversion, accounting exports, and a security review once Blood 1.0 and audited cryptography exist.

## 10. Out of scope
Real money until Stage 5 (locked, see section 9 and `docs/live-readiness.md`), holding customer funds, KYC, card storage, currency exchange with live rates, mobile SDKs.

## 11. Every release needs
- All tests passing, including the rules in section 7.
- Updated README, quick start and architecture diagram.
- Measured benchmarks with the test setup.
- The safety warning and an honest list of what's missing.
