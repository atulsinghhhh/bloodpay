# Phase 1 — Money and UPI (Stage 1, step 1)

> WARNING: Blood is pre-alpha; its crypto and TLS are unaudited. BloodPay is for testing, learning and demos only.

Approved by the user in chat after Phase 0, with these answers: layout approved (create only current-phase folders; ledger core stays free of bsqlite); QR = review bqr / blood-qr and vendor one only if small, safe and working on 0.0.27; money stays plain `i64` minor units (no `decimal`); `crypto.Unaudited` is fine; make one harmless HTTPS call early.

## Scope
1. `pkg/money`: `Currency`, `Money` (i64 minor units), checked add/sub/neg/mul, `Rounding` modes, overflow-free `mul_div`, ratio `allocate` and `split_even` (largest remainder, sum always equals total), Indian and international formatting, strict amount parsing.
2. `pkg/qr`: vendored `adonm/blood-qr` (Apache-2.0, commit 4df6dc4), unmodified, credited.
3. `pkg/upi`: build, parse and validate `upi://pay` links (pa, pn, am, cu, tn, tr); SVG and terminal QR output on top of `pkg/qr`. Depends on `money` and `qr`.
4. HTTPS smoke test: one harmless GET to prove `http.tls` works on this Mac (no secrets, no BloodPay data). Result goes in NOTES.md.
5. Tests: unit tests, property tests (verify), and an independent QR decode check (macOS CoreImage) so "it scans" is measured, not assumed.

## Not in this phase
Ledger, providers, simulator, server, CLI, anything with bsqlite.

## Done when
`blood check` and `blood test` pass; property tests pass; generated UPI QR codes decode back to the exact link using an independent decoder; HTTPS call result recorded honestly.

## Result (2026-12-30)

| Check | Result |
|---|---|
| `blood check` | ok |
| `blood lint` | 0 findings |
| `blood test` | 53 passed, 0 failed (money 29, upi 15, qr 9 vendored) |
| Mutation checks | 5 deliberately planted bugs (2 in rounding/splitting, 3 in UPI) were all caught by the tests, then reverted |
| Independent QR decode (Apple CoreImage) | 21 of 21 decode to the exact text: QR versions 1-9 at each size boundary + 3 real UPI links (one with UTF-8). Negative control (damaged code) fails to decode. |
| HTTPS | GET https://example.com/ works (`ok=true bytes=577`). Certificate rejection NOT proven (see NOTES.md). |

## Open problems
1. TLS certificate verification unproven (inconclusive negative controls). User decision: check at the start of Phase 5.
2. QR is limited to 230 bytes (versions 1-9, level L). Fine for UPI links; a long note + name can exceed it and is refused with `TooLongForQr`.
3. Property tests use a fixed seed each (200-600 trials); the full 1M-operation run belongs to the ledger phase.
4. (Resolved) SPEC.md saved in the repo root.
5. Nothing here has run on Linux or Windows.
