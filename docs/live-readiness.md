# Live readiness checklist

> BloodPay is test mode only. **Live mode is LOCKED** (SPEC rule 10, Stage 5). Nothing in this repository accepts a live key or opens a live ledger. This file lists what must be true BEFORE that changes. Every item needs evidence (a link, a report, a dated test result), a named owner, and the project owner's sign-off. Nothing here is legal advice: items marked LEGAL must be confirmed with qualified counsel and the provider.

How the lock works today (so nobody has to guess): `mode.Mode` has `Test` and `Live`; `mode.Mode.require_unlocked` is the single gate and fails with `LiveLocked` for `Live`; provider config, payments, events, webhooks and `ledger_store` all carry a mode and refuse `Live` through that one gate; keys are accepted only if they positively start with a test prefix (`rzp_live_`, `sk_live_`, `rk_live_` are refused by name); a ledger file records its mode and refuses to open under another. To unlock, a later phase changes ONE constant and adds the checks below. No flag, environment variable, config file or command-line option can do it.

## A. Cryptography and TLS
- [ ] Audited cryptography in use for HMAC (webhook signatures), hashing and randomness. Today: Blood's `crypto.Unaudited` (pure) on macOS; `crypto.openssl.Live` exists for Linux. Decide the production platform, switch to the audited layer, and test the same vectors on it.
- [ ] Audited TLS client. Today: Blood's `tls` is labelled unaudited (`tls.Unaudited`); `tls.openssl.Live` exists for Linux. Evidence needed: the gate (`tools/tlsgate.sh`: rejects self-signed, wrong host, expired, unknown CA) passes on the production stack, and an outside reviewer has looked at how it is wired.
- [ ] Constant-time comparisons for every secret check (done with `std.crypto.ct_eq`; re-verify after any change).
- [ ] The compiler: Blood is pre-alpha and pinned to 0.0.27. Decide whether a pre-1.0 compiler is acceptable for money, or wait for a stable release; define the upgrade and regression-test procedure.

## B. Outside security review
- [ ] An independent review of: webhook verification, key handling, the HTTP client (redirects, host pinning, size limits), the ledger and store (durability, locking), the API and dashboard (Stage 2), and the deployment.
- [ ] A penetration test of the running system. All high and medium findings fixed or accepted in writing.
- [ ] Threat model written and kept current (who can reach what; what a stolen key or database can do).
- [ ] Dependency review: every package pinned by hash (`package.lock`), each reviewed for what it can reach (caps); no package added without review.

## C. Secrets and keys
- [ ] Secret storage in a proper secret manager or an HSM/KMS (today: environment variables, fine for test keys only). No secret in a file in the repository, an image, a log, a crash dump or a command line.
- [ ] Key rotation procedure for provider API keys and webhook secrets (Stripe supports rolling a webhook secret with a 7-day overlap; Razorpay: check), rehearsed, with zero downtime and no missed webhook.
- [ ] Separate live keys, live webhook secrets, live database path and live ledger file, never shared with test; least-privilege keys (Stripe restricted keys `rk_`); IP allow-listing where the provider offers it.
- [ ] Access control for who can read live secrets, with an audit trail; offboarding procedure.
- [ ] Redaction verified in logs, errors and metrics (the canary test, run against production logging).

## D. Data durability, backups, recovery
- [ ] Linux production build; build, tests, lock test, crash script and durability settings verified on the production OS and filesystem (the Linux check scheduled before Phase 9; `fullfsync` is macOS-only and must not block start-up on Linux).
- [ ] Hardware and filesystem flush behaviour verified (a real power-pull test on the production class of machine); fsync honoured by the storage layer (cloud block storage behaves differently).
- [ ] Backups: consistent, encrypted, off-machine, automatic; the ledger journal is append-only so incremental backup is possible, but there is no backup tool yet. Restore DRILLS with a measured recovery time (recovery is about 1 second per 825,000 journal records today, and the whole state lives in memory: 3b and the audit memory spike must be resolved before real volume).
- [ ] High availability or a documented, rehearsed failover: today one process holds an exclusive lock on one SQLite file. Define RPO and RTO and prove them.
- [ ] Retention policy for idempotency keys and old data (today kept forever); archival; legal retention periods (LEGAL).
- [ ] Event persistence (Phase 6): webhook events, review notes and events waiting for earlier ones saved durably; replay protection by event id (Razorpay sends no timestamp).

## E. Monitoring and operations
- [ ] Metrics, logs and tracing without secrets; dashboards for payment success rate, webhook lag, ledger audit, queue depth, error rates, disk and memory.
- [ ] Alerts with an on-call owner: failed audit, a ledger/provider mismatch, webhook signature failures, a review note or conflict raised, store `Failed`, disk full, provider outage.
- [ ] A scheduled `expire_due` (D17), scheduled audit, and daily reconciliation against provider settlement reports (Stage 4) with differences reported.
- [ ] Kill switch: stop taking payments and stop processing webhooks without losing events; a runbook for each alert; incident response and post-mortem process; status communication.
- [ ] Load test of the full system (Phase 26) with measured limits; rate limiting and abuse protection on the public API.

## F. Product and correctness gates
- [ ] Every SPEC section 7 rule has a passing test on the production stack, including rule 9 (test and live never mix).
- [ ] Late success, conflicts, unrecognized provider values and duplicate payments are surfaced to a human with a working review queue (today they come back as review notes; the queue is Stage 4), and someone is assigned to look at them daily.
- [ ] Reconciliation to zero differences against real provider settlement reports; fees, settlements and payouts modelled (Stage 4); a lost dispute after a refund recorded properly (Phase 21 note).
- [ ] Refund and dispute flows run end to end in the providers' test modes and sandbox on the real account setup.
- [ ] Provider API versions pinned and an upgrade procedure (Stripe: pinned `Stripe-Version`).

## G. Legal, regulatory and provider requirements for India (LEGAL: confirm each with counsel and the provider)
- [ ] Who holds the money. If BloodPay only orchestrates a licensed provider (Razorpay, Stripe), say so in writing. If BloodPay itself collects, holds or settles customer funds, RBI Payment Aggregator authorisation (and cross-border rules for USD, PA-CB) may apply: BloodPay's SPEC currently says it does NOT hold customer funds.
- [ ] Provider live activation: business KYC and verification, bank account, website, terms, privacy and refund policies, settlement account; whether the chosen provider serves your entity and currencies (Stripe's availability to Indian businesses must be checked, not assumed); provider-specific restrictions on prohibited businesses.
- [ ] Card data: BloodPay never sees or stores card numbers (hosted checkout only); confirm the PCI DSS scope that remains (SAQ A or similar) and RBI's rules on storing card data and tokenisation.
- [ ] Data localisation: RBI requires payment-system data to be stored in India; confirm where servers, backups and logs live.
- [ ] Personal data: India's Digital Personal Data Protection Act, 2023 and its rules: lawful basis and consent, notices, retention, deletion, breach reporting, data-processor agreements with providers and hosts.
- [ ] Tax and invoicing: GST registration and invoicing rules, e-invoicing thresholds, TDS, record retention periods (Stage 3 invoices are marked demo only until reviewed by a tax professional).
- [ ] Contracts: merchant terms of service, privacy policy, refund and dispute policy, SLAs, liability and indemnity; incident-reporting obligations to the provider and regulators (RBI, CERT-In).
- [ ] Insurance and company structure appropriate to handling merchant payments.

## H. Live-mode switch design (for the later phase)
- One new function enables `Mode::Live`; it checks this list was signed (a signed file, not a flag) and refuses otherwise.
- Separate everything per mode: provider keys, webhook secrets, ledger file (the store records its mode in its meta table and refuses a mismatch), config file, account codes in reports, metrics labels.
- A webhook whose mode differs from the configuration is rejected before any state change and counted (Stripe sends `livemode`; Razorpay's live and test webhooks are signed with different secrets).
- Pilot with one merchant and tiny amounts, reconcile by hand daily, kill switch ready; only then widen.

## Earlier decisions that make live mode hard (honest list, 2026-12-30)
These are not blockers to design, but each needs real work before live:
1. **One process, one SQLite file, one exclusive lock** (D24): no replication or failover, no online backup tool. Needs an HA/backup design (section D).
2. **All state in memory, recovery replays the whole journal** (D26, 3a only): memory grows about 0.5 KB per journal record and recovery time grows linearly; the audit spikes to about 3x. 3b and a lighter audit must be done before volume (already noted for Phase 26).
3. **Unaudited cryptography and TLS on macOS** (D9, Phase 0): the audited OpenSSL-backed layers exist for Linux but nothing has been run on Linux yet (the Linux check is scheduled before Phase 9).
4. **Events, review notes and waiting events are in memory** (`payments.Tracker`, Phase 4): a restart loses them until Phase 6; Razorpay webhooks carry no timestamp, so durable event-id de-duplication is mandatory.
5. **`Store.open_unsafe_fast` is in the public API** (Phase 3): must become unreachable from the server and from any config (already noted); it is the one function that can break durability.
6. **Idempotency keys are kept forever** (D12): unbounded growth, no retention policy.
7. **A pre-alpha compiler** (Blood 0.0.27) and unaudited packages: a stability and supply-chain risk for money.
8. **Ledger time cannot go backwards** (D13) while real provider events arrive late and out of order: postings must use processing time with the event time kept in the memo (noted for Phase 6).
9. **Disputes are minimal and refunds + disputes are capped at the captured amount** (D35): a real dispute after a refund must be recordable (noted for Phase 21).
10. **No fees, settlement, payout, tax or multi-merchant model yet** (D34, Stages 3-4).
11. **Only INR and USD will be supported at first** (the 14-currency enum includes three-decimal currencies whose provider rules are unchecked).
None of these is a decision I would reverse; the mode design adds no new obstacle.
