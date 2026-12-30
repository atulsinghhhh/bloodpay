# Phase 5 — Razorpay and Stripe test-mode clients, signature checks — PLAN, awaiting OK

> WARNING: Blood is pre-alpha; its crypto and TLS are unaudited. BloodPay is for testing, learning and demos only.

Status: **PLAN ONLY. No Phase 5 code written.** Phase 4 accepted. Sources for every provider fact below are the providers' own docs, read on 2026-12-30 (URLs in section 11). Where a doc is silent I say "not documented" and plan a check, not a guess.

## 0. Gate: TLS must be proven before any provider call (deferred from Phase 1)
Phase 1's badssl.com checks were inconclusive (timeouts, not certificate errors). New method, no internet needed: generate certificates locally with `openssl` and serve them with `openssl s_server` on localhost, then connect with Blood's client:
| Case | Must |
|---|---|
| self-signed, not trusted | be REJECTED with a certificate error |
| the same cert after inserting it into a `tls.TrustStore` | be ACCEPTED (positive control: proves the rejection above was about trust, not a broken setup) |
| trusted CA, certificate for a different host name | be REJECTED |
| trusted CA, expired certificate | be REJECTED |
| certificate signed by a CA that is not in the store | be REJECTED |
The first step is a probe of what Blood's `http`/`tls` actually do (system roots by default? host-name check? expiry check?). If Blood cannot reject any one of these, Phase 5 STOPS there and I report the gap: no key is ever sent over a connection that does not verify. Passing also needs one real run against api.stripe.com and api.razorpay.com with no key (a 401 is a success: it proves a verified TLS session).

## 1. Fix D36: "not found" never proves "nothing was created"
Facts: Stripe search "won't be immediately available" after a write ("under normal operating conditions ... under 1 minute", longer in an outage) and is **not available in India**; Stripe's list API has no metadata filter; neither provider documents lookup by our own reference that is read-after-write. A request that timed out may also still be executing.
New rules (will replace D36; the old text is amended now in decisions.md):
1. After an `Unknown` result the ONLY safe next step is to **retry the same call with the same idempotency key on the same provider**. Never a new key, never another provider (no failover on `Unknown`, and never on a lookup that found nothing).
2. `find_payment` returns `Found(payment)` or `NotFound { exactness }`. `exactness` says how the lookup was done: `Authoritative` (retrieve by id, or a list the provider documents as read-after-write) or `Eventual` (search). `NotFound` means "not seen yet", never "does not exist". Only `Found` is evidence.
3. The shared suite stops asserting "None means safe". It asserts: same-key retry returns the one payment and never makes a second; `Found` after a processed timeout; and a new scenario in the simulator, **request still in flight** (lookup says NotFound, the call completes afterwards, same-key retry returns it; while running it answers `InProgress`, Stripe's 409).
4. Stripe has no keyed lookup for us, so its `find_payment` is a list-by-created-window scan that checks our reference stored in `metadata` ourselves (list is documented as the read-after-write option); it reports `Authoritative` only for what that list returned. Idempotency keys expire (Stripe: kept "at least 24 hours"), so a same-key retry after more than 24 h is not safe: the client refuses it and forces a reconcile first.

## 2. Idempotency per operation, from the real docs
| Operation | Stripe | Razorpay |
|---|---|---|
| create payment | **native**: `Idempotency-Key` on every POST, up to 255 chars, kept at least 24 h, replays the saved response (also 500s), conflict while in flight = 409 | **none for orders**; `receipt` (max 40) must be unique: a duplicate is rejected with 400 "Duplicate request" (natural key) |
| capture | native (POST) | **none documented**; capture of a non-authorized payment errors |
| cancel / void | native (POST) | **does not exist** (no cancel for orders or authorized payments in the docs; an authorized payment is auto-refunded after the capture window, 3 days by default) |
| refund | native | **native**: `X-Refund-Idempotency` (at least 10 chars; same body required; 409 on conflict or in flight), plus `receipt` unique per payment |
| checkout / payment link | native (POST); Checkout Session also has `client_reference_id` (max 200) | **none**; `reference_id` (max 40) must be unique ("already attempted" 400) |
Two things were not verifiable in the docs and are checked against recorded or live test-mode responses before I rely on them: that the general Stripe POST rule really covers each endpoint (the endpoint pages do not restate it), and the exact error Stripe returns for same-key-different-input (type and code not documented).
**Interface, honest about it (no faking):** a new `capabilities()` says, per operation, `Native` (provider replays by key), `NaturalKey` (a unique reference makes a duplicate fail, and the client turns that into "fetch the existing one, compare, return it or DuplicateKeyDifferentInput") or `None` (the caller must check state before retrying; the client refuses a blind retry). Razorpay capture is `None`. Unsupported operations (Razorpay cancel) return `Unsupported`.

## 3. How the providers map onto our one `Payment`
**Stripe: one PaymentIntent (`pi_`) = one Payment.**
| PaymentIntent | Payment state |
|---|---|
| requires_payment_method, requires_confirmation, requires_action | created |
| processing | pending |
| requires_capture | authorized |
| succeeded | captured |
| canceled | cancelled |
| `payment_intent.payment_failed` (PI returns to requires_payment_method) | failed (attempt failed, see section 4) |
Refund (`re_`): pending / succeeded / failed / canceled / requires_action map to our refund records (only succeeded counts). Disputes `du_` (not `dp_`): `charge.dispute.created` -> opened; `charge.dispute.closed` with status won -> won, lost -> lost; `warning_closed` and other statuses are NOT guessed, they are reported (section 9). `capture_method: manual` = authorize-only; `amount_to_capture` = partial capture (remaining released). Our reference goes in `metadata` (limits 50 keys, 40-char keys, 500-char values) and `client_reference_id` for Checkout.
**Razorpay: an Order (`order_`) = one Payment; the customer's attempts are `pay_` objects under it.**
- Razorpay's docs say the Payments API can only fetch and capture payments "and not to collect payments": a payment is created on the customer's device by Checkout. So our `create_payment` creates the **Order** (`receipt` = our reference, amount in paise, notes) and returns a Payment in `created`; `id` stays the order id. The real `pay_` id attaches when an attempt appears (new field `attempt_id`); capture and refund go to that `pay_` id, which the client resolves through `GET /orders/:id/payments`.
- Order status created/attempted/paid -> created/pending/captured. Payment status created/authorized/captured/failed/refunded, and refund_status partial/full, map onto authorized, captured, failed and the refund records. An order can have any number of attempts and "can only move to paid/captured once".
- Auto-capture is a dashboard setting; with manual capture our `capture` is `POST /payments/:id/capture`. The docs say the amount must equal the authorized amount, so **partial capture is not supported** on Razorpay (reported as `Unsupported`, not emulated). Authorized payments not captured within 3 days are refunded automatically.
- Refund `POST /payments/:id/refund` (amount omitted = full), statuses pending / processed / failed.
- `create_checkout` on Razorpay = a **Payment Link** (`reference_id` = our reference, `expire_by` at least 15 minutes ahead and at most 6 months).
- Because a server cannot make Razorpay payments, the shared suite cases that need a completed payment (capture, refund, decline) cannot be automated against Razorpay test mode. They run against **recorded responses** for Razorpay and are reported as such; the cases that only need an order (create, key reuse, lookup, bad input, checkout, webhooks) run live.

## 4. Attempts, and what "late success" means for real providers
Both providers let a customer retry after a failure (Stripe: PI goes back to requires_payment_method; Razorpay: another `pay_` under the order) and Razorpay documents UPI payments shown Failed that later turn Authorized. My Phase 4 rule would flag EVERY retry as a late success. Proposal: events carry an `attempt_id`; `LateSuccess` (and the review flag) applies only when the confirming event is for the SAME attempt that failed, or the attempt is unknown. A success from a NEW attempt after a failed one is a normal `Applied` (the transition table is unchanged, `failed -> authorized/captured`). Needs your OK (decision 2).

## 5. Interface changes (the simulator and the shared suite are updated first)
1. `find_payment` -> `Lookup` (`Found` or `NotFound { exactness }`), section 1.
2. `cancel(key, payment_id) -> Payment` with an idempotency key (SPEC 4.4 did not list it; you asked for it). Allowed before capture; after capture it is `InvalidState` (use refund). Stripe cancels a PaymentIntent (for requires_capture the remaining amount is released). Razorpay: `Unsupported`. New shared-suite cases: cancel an authorized payment; cancel is idempotent by key; key reuse with different input refused; cancel after capture refused with `NothingCreated`; cancel of an unknown id is `NotFound`; and for a provider that reports `Unsupported`, the case passes only if it says so, never by pretending.
3. `capabilities()`, section 2.
4. `parse_webhook(request)` takes the whole request (headers, raw body, our `now`), because Stripe's signature is in a header with a timestamp.
5. `ErrorKind` gains `InProgress` (409) and `Unsupported`, `Unparseable` for responses we cannot read.
6. `Payment.attempt_id`, `Event.attempt_id`, section 3 and 4.
7. Parsers return what they could not understand as data (section 9), never crash, never guess.

## 6. Packages (dependencies point down; `money`, `ledger`, `providers`, `payments` stay pure and network-free)
| Package | Depends on | Does |
|---|---|---|
| `webhooks` | `crypto` | signature verification only: pure functions plus the HMAC service |
| `provider_http` | `http`, `http.tls`, `tls`, `std.json` | an `Http` service (`send(request) -> response`) with a **Live** layer (real HTTPS, verified TLS) and a **Replay** layer (recorded responses from fixture files, no network); redaction; request/response size and time limits |
| `provider_stripe` | `providers`, `provider_http`, `webhooks`, `money` | the `Provider` layer for Stripe |
| `provider_razorpay` | same | the `Provider` layer for Razorpay |
Each provider layer `needs { Http }` and is a normal `layer` of the `Provider` service (D29), so the shared suite runs on it unchanged, side by side with the simulator.
**Bytes are only added to the workspace with caps:** `Net`, `Clock`, `Fs` (for `provider_http`'s live layer), as already granted for `tls`/`http` in `workspace.blood`. Nothing else is added; I will ask before using any package outside the official ones.

## 7. Keys, test mode only
- Read from environment variables, never from files in the repo, never typed in chat. Names: `STRIPE_TEST_SECRET_KEY` (`sk_test_` or `rk_test_`), `STRIPE_TEST_WEBHOOK_SECRET` (`whsec_`), `RAZORPAY_TEST_KEY_ID` (`rzp_test_`), `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_TEST_WEBHOOK_SECRET`.
- **Fail closed:** a key is accepted only if it POSITIVELY starts with a test prefix. `rzp_live_`, `sk_live_`, `rk_live_` (and publishable `pk_`, or anything unrecognised) are refused at construction with an error that never prints the key. Note: Stripe's docs name `sk_test_`/`sk_live_`/`rk_live_`; the `rk_test_` and `rzp_test_`/`rzp_live_` prefixes are NOT stated on the doc pages I read, so I will confirm them against a real test key before relying on them, and refuse anything I cannot positively recognise.
- Secrets are wrapped (`std.Redacted`) so formatting, `Show`, errors and transcripts print `[redacted]`. Tests plant a canary secret, drive every error path, and assert the canary appears in no output, error text, fixture or log. A source scan test fails if a string shaped like a live key, or a long test key, is found anywhere in the repository. (This folder is not a git repo; the scan is the guard.)
- Authorization is built in one place and attached only to a verified TLS connection to the provider's own host name.

## 8. Webhook signatures (verified in constant time over the raw body)
- **Stripe:** header `Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>][,v0=...]`. Signed payload = `t` + "." + the unmodified body; HMAC-SHA256 with the endpoint secret; accept if ANY `v1` matches (multiple during secret rolling); ignore unknown entries and schemes (the docs require that); reject a missing `t` or missing `v1`; **tolerance 5 minutes** against our injected clock, applied in both directions; never tolerance 0.
- **Razorpay:** header `X-Razorpay-Signature` = HMAC-SHA256 (hex) of the raw body with the webhook secret. The docs mention **no timestamp or tolerance**, so none can be checked; replay protection is the event id (`X-Razorpay-Event-Id`, unique per event, kept on automatic retries) plus our own idempotent handling (Phase 6 stores seen ids). Said plainly in the docs of the package.
- Comparison with `std.crypto.ct_eq` on DECODED bytes of equal length (length is checked first; hex parsing is strict, so upper/lower case and garbage are handled without early exits on content). The body is never parsed or re-serialized before verifying; verification happens before any JSON parsing.
- A webhook secret must be non-empty and recognisably a secret (Stripe `whsec_`); an empty or missing secret makes the verifier refuse everything. The simulator's placeholder (`sim-v1`) and a body signed with the wrong secret are tested against both real verifiers and must be rejected; the simulator layer is the only thing that accepts the placeholder.
- HMAC runs on Blood's `crypto.Unaudited` (pure) layer on macOS: stated in the package docs; checked against RFC 4231 test vectors and against signatures computed independently with `openssl dgst -hmac` for both formats.
- Unknown or oversized headers, bodies over a size limit (e.g. 1 MB), and duplicate signature headers are rejected cleanly.

## 9. Unknown statuses, events and fields: reported, never guessed
Provider docs: Stripe says its event list is "continually evolving" and API versions are monthly; Razorpay does not say. So every mapping table has an explicit "unknown" outcome:
- an unknown PaymentIntent/payment/refund/dispute status or event type that we care about -> `Unrecognized { provider, what, value, object_id }` returned to the caller (nothing applied, nothing posted, a review note); the HTTP layer still answers the webhook 2xx so the provider does not retry forever (Phase 6 stores the record);
- event types we deliberately ignore (customers, invoices, payouts...) -> `Ignored`, counted;
- an unknown payment method -> `Method.Other` (already); a currency we do not support -> `Unrecognized`, not a silent conversion;
- malformed JSON, wrong types, negative or huge amounts, missing ids, oversized ids -> `Unparseable`, never a crash (tested by mutating every fixture).
The Phase 5 report lists every unrecognized value seen in the fixtures and in the live runs.

## 10. Ledger keys and real provider ids (D12: at most 128 bytes)
Documented facts: Stripe documents NO maximum object-id length (only: idempotency key 255, `client_reference_id` 200); Razorpay documents NO id length either. Examples seen: `order_RB58MiP5SPFYyM`, `pay_G3P9vcIhRs3NV4`, `rfnd_FP8QHiV938haTz`, `plink_...`, `pi_...`, `re_...`. A typical refund key `pay:razorpay:<order>:refund:<rfnd>` is about 65 bytes; a Stripe one about 75. Fine today, but not guaranteed.
Safe handling: ids from a provider are validated when parsed (printable, at most 255 bytes, no `:`-confusion issues), and each ledger key is built by one function: if the readable key is over 128 bytes (or has characters the ledger refuses) it becomes `pay:<provider>:h:<sha256 hex>` of the canonical text (always under 100 bytes, deterministic, collision-proof, never truncated), with the readable form in the memo. Tests use 300-byte synthetic ids and check: no `InvalidKey`, the same inputs always give the same key, different inputs different keys.

## 11. Tests: no network by default
- **Default (`blood test`):** recorded or documented sample responses and webhook bodies in `fixtures/`, replayed through the `Replay` layer. Each fixture file says where it came from: `documented` (copied from the provider's docs) or `recorded` (captured from my own live test-mode run, with all secrets and personal data removed). I will not invent response bodies and call them recorded.
- **Live test-mode (`blood test --tag live`):** only when the env vars exist; otherwise reported as SKIPPED with the reason. Never part of the default run, never in the million test.
- The shared suite (`providers.run_all`) runs on Stripe and Razorpay layers with their own `Fixtures`; cases a provider cannot do (Razorpay cancel, partial capture, server-side payments) are reported as skipped or unsupported, never as passed.
- Mutation checks: skip the signature compare, accept `sim-v1`, ignore the timestamp, send a live key, log the key, treat NotFound as proof, ignore an unknown status: each must be caught.
**Keys I need from you (all optional; I will not ask for them in chat, you set them in your shell):**
1. Razorpay test mode: `RAZORPAY_TEST_KEY_ID`, `RAZORPAY_TEST_KEY_SECRET`, `RAZORPAY_TEST_WEBHOOK_SECRET` (needed for live Razorpay cases, which can only create orders).
2. Stripe test mode: `STRIPE_TEST_SECRET_KEY` (a sandbox `sk_test_`/`rk_test_`) and `STRIPE_TEST_WEBHOOK_SECRET`. Stripe availability to Indian accounts is your call; skipping Stripe live runs is fine, the recorded cases still run.
Without any keys all default tests still pass.
Sources: docs.stripe.com (api/idempotent_requests, error-low-level, search, api/payment_intents/*, api/refunds, api/disputes/object, webhooks, keys, testing, api/checkout/sessions/create, api/payment-link/create, api/metadata, api/versioning) and razorpay.com/docs (api/orders/create, api/payments/capture, api/refunds/create-normal, payments/payments/late-authorisation, payments/refunds/auto-refunds, api/payments/payment-links, webhooks, webhooks/validate-test, webhooks/best-practices, webhooks/all, api/authentication, payments/payments/test-card-details).

## 12. Order of work
0. TLS probe and proof (the gate), plus a no-key verified-session check against both hosts.
1. Interface changes in `providers` + simulator + shared suite (D36 fix, cancel, capabilities, lookup, in-flight scenario, attempts); all existing tests stay green.
2. `webhooks` with vectors and negative controls.
3. `provider_http` (Live, Replay, redaction, limits) and the key handling with the canary and source-scan tests.
4. `provider_stripe` against documented samples, then live if keys exist.
5. `provider_razorpay` likewise.
6. Unknown-value fuzzing of every fixture, mutants, docs (decisions D38+, NOTES.md), report. Then stop.

## 13. Not in this phase
Routing and failover (Phase 24), persisting events and the outbox (Phase 6), disputes beyond the minimal record (Phase 21), Cashfree and PayPal, fees and settlement, subscriptions, refund speed options (`optimum`), any live-mode call, any currency but INR and USD (Stripe documents three-decimal currencies and others that need care; the rest stay refused until checked), a webhook HTTP server.

## 14. Decisions I need from you (my default first)
1. The interface changes in section 5 (cancel, capabilities, `Lookup`, `parse_webhook(request)`, `InProgress`/`Unsupported`/`Unparseable`).
2. The attempt-level rule for late success (section 4).
3. Razorpay mapping: Payment = Order, `create_checkout` = Payment Link, no partial capture, no cancel (`Unsupported`).
4. Razorpay shared-suite cases that need a customer payment run on recorded responses only.
5. INR and USD only in this phase.
6. If the TLS gate fails: stop and report (default), rather than work around it.
7. Which keys you will set (Razorpay only, or both).

## Done when
`blood check`, `blood lint` (0 findings), `blood test --skip-tag million` pass with no keys and no network; the TLS gate cases pass with their positive control; both providers pass the shared suite on recorded/documented responses; webhook verifiers pass vectors and reject the simulator placeholder, tampering, stale timestamps and empty secrets; live keys are refused; the canary and source scans are clean; every unknown value is reported; docs updated. Live test-mode runs are reported separately if you set keys. Then I stop and report.
