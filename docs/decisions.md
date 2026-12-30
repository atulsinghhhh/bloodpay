# Design decisions

> WARNING: Blood is pre-alpha; its crypto and TLS are unaudited. BloodPay is for testing, learning and demos only.

Newest last. Each entry: what, why.

## D1. Workspace with one package per module (Phase 0/1)
`workspace.blood` lists `pkg/*` and `tools/*`; toolchain pinned to 0.0.27. Every package sets `caps` (`[]` for pure ones), so a module cannot reach the network or disk unless it declares it. `money`, `qr`, `upi` are `caps: []`.
Folders are created only when their phase starts.

## D2. Money is `i64` minor units + a `Currency` enum (no `decimal`, no floats)
Chosen by the user. `Currency` is an enum of 14 ISO 4217 codes (INR, USD, EUR, GBP, JPY, AED, SGD, AUD, CAD, CHF, CNY, HKD, KWD, BHD) so currency can never be an arbitrary string. Adding one means updating each `match` (the compiler enforces exhaustiveness for the ones without `_`).
Mixed-currency arithmetic fails with `CurrencyMismatch`; nothing is ever converted.

## D3. Checked arithmetic, errors as a small enum
Every operation that can overflow, divide by zero or mix currencies fails with `money.Error` instead of wrapping. Std failures (`std.Overflow`, `std.DivByZero`) are mapped at the package boundary.
`i64::MIN` is treated as unrepresentable in negation/abs/ratio results (fails `Overflow`) rather than special-cased.

## D4. `mul_div` through a 128-bit intermediate
`amount * num / den` uses `std.u64.mul_wide` and `div_rem_wide`, so intermediate products never overflow; the call fails only if the final result does not fit in an `i64`. All fees, tax and proration will go through this one function.

## D5. Seven rounding modes, ties defined explicitly
TowardZero, AwayFromZero, Floor, Ceiling, HalfUp (ties away from zero), HalfDown (ties toward zero), HalfEven. The sign is applied by direction, so negative values mirror positive ones (tested for every mode).

## D6. Splitting = largest-remainder method
`allocate` gives each share `floor(total * ratio / sum)`, then hands the leftover units one each to the largest fractional remainders, earliest index winning ties. Guarantees (property-tested): shares sum to the total, each share within one unit of exact, deterministic, zero ratio gets zero, negative totals mirror positive ones.

## D7. UPI: strict, conservative, and honest about scope
Field rules (VPA charset/length, name <= 99 bytes, note <= 80, reference <= 35, amount > 0 and INR only) are BloodPay's own conservative checks, not an NPCI certification. Parser refuses a repeated known parameter (so two payees cannot hide in one link), requires the exact `upi://pay?` prefix, decodes `+` as space and `%XX` as UTF-8 bytes (invalid UTF-8 refused), and ignores unknown parameters. `@` is left unescaped in `pa` when building (as UPI apps write it) but `%40` is accepted when parsing.

## D7a. Where QR/SVG live
The vendored `qr` package stays byte-for-byte unmodified (license/credit). SVG output and the UPI-specific glue live in `pkg/upi`.

## D8. QR: vendor `adonm/blood-qr`, not `B-Kingston/bqr`
Reviewed both. `bqr` is ~27,600 lines (pins Blood 0.0.23 in its workspace) - too big to audit. `blood-qr` is 736 lines, `caps: []`, no dependencies, no FFI, Apache-2.0, builds on 0.0.27, and its 9 tests pass. I also checked its version/capacity/block tables against ISO/IEC 18004 by hand and then verified 21 generated codes (all versions 1-9 at their size boundaries, plus real UPI links) with Apple's CoreImage detector, which is an independent implementation. A negative control (heavily damaged code) fails to decode, so the check can fail.
Limits to remember: versions 1-9, error correction L, byte mode, max 230 bytes. Not implemented in the vendored code: the "finder-like pattern" penalty rule when picking a mask (only affects which valid mask is chosen, not validity).
Copied at commit `4df6dc4`; see `pkg/qr/CREDIT.md`.

## D9. HTTPS stack for later phases
`http` + `http.tls` + `tls` (unaudited). Client wiring that works on 0.0.27: `provide { std.sys.Host, std.tasks.PoolTasks, http.DnsLookup, tls.Unaudited, http.Client.Live }`. Needs grants for `schedule` (Clock) and `tls.io` (Fs, Net), kept in `workspace.blood`.

## D10. The ledger is a replayable journal (Phase 2)
State changes only by appending a `Record` (AccountOpened, TxPosted, HoldPlaced, HoldPosted, HoldVoided, HoldExpired). One private function, `apply_record`, is the only code that mutates the ledger; live commands and `Ledger.replay` both go through it, so "replay equals live state" is true by construction and `audit` still checks it. The storage phase only has to persist each command's records in one storage transaction and replay them on start-up; `pkg/ledger` has no storage dependency (`caps: []`, depends on `money` only).

## D11. Commands validate fully, then apply once
Every command: (1) check the idempotency key, (2) check time and expire due holds, (3) validate everything, (4) build one Record and apply it. A refused command therefore leaves the ledger untouched, except that holds already due are expired first (that is time passing, not the command).

## D12. Idempotency
Key + canonical input text (`fp`, which excludes the clock). The full input is stored and compared exactly, so there is no hash-collision risk. Same key + same input returns the original id with `replayed: true` and changes nothing, not even the clock; same key + different input, or a different kind of command, is `IdempotencyConflict`. A refused command does not consume its key. Lookups use `std.SecureMap` with a caller-supplied `hash_key` (`Ledger.new(hash_key)`), because keys come from outside; supplying the key keeps the ledger pure and deterministic. Keys are 1-128 printable bytes.

## D13. Signs, sides, ids (the six approved defaults)
Entries: debit positive, credit negative; every transaction sums to zero per currency. Balances are reported on the account's normal side. Ids are sequential `u64`; each account also has a unique caller `code`. At most 100 entries per transaction. Time never goes backwards (equal is fine), which makes `balance_at` a binary search. Partial capture of a hold is allowed. Reversals still respect `no_negative`.
Added while building: an account may appear only once per transaction (`DuplicateAccount`); `i64::MIN` entries are refused (cannot be negated, so could never be reversed); memo is at most 256 printable bytes; hold `debit`/`credit` accounts must differ and share a currency.

## D14. Holds
A hold reserves money on whichever leg would REDUCE an account's normal-side balance (debiting a credit-normal account, or crediting a debit-normal one). Reserving changes *available* (balance minus reservations), never the balance. Checks against `no_negative` use available, so a plain posting cannot spend held money.
Two rules added by the user for this phase:
1. A posted hold can never exceed the held amount (`AmountExceedsHold`); posting less releases the rest.
2. Expired holds free their money before any later command looks at a balance: every command runs `expire_due(now)` after the idempotency lookup and before validation (even a command that then fails), and a hold expires when `now >= expires_at`. `available(id, now)` also treats due holds as released without needing a command to run. A replayed (idempotent) command is answered before expiry runs and so changes nothing.
Expiry is applied by the ledger itself as a `HoldExpired` record at the time it was noticed (`at` = that command's `now`), oldest `expires_at` first, ties by hold id; it is not applied at `expires_at` itself, because the ledger has no clock of its own.

## D15. The audit recomputes rather than trusts
`Ledger.audit` recomputes from raw transactions, holds and journal: per-transaction shape and zero-sum per currency; total debits == credits per currency; balances and per-account running totals; reservations; `no_negative`; hold legality (final states never change, posted <= held, exactly one transaction per posted hold with the right entries, expired only once due); reversal links; idempotency records matching the journal one-to-one; time order; and finally replay-equals-live. Tests tamper with private state to prove each check can fail.

## D16. Random testing uses an independent shadow model
The driver predicts the outcome of every command (including the exact error for invalid ones) from a separate, much simpler model, compares every balance after every operation, and runs the audit at intervals. Coverage counters are asserted so a branch that is never reached fails the test: this caught a gap in my own driver (it never posted a hold for exactly its full amount).

## D17. REQUIREMENT for the server phase: periodic `expire_due(now)`
Expiry is lazy (D14): a hold is recorded as expired only when some command or `expire_due` runs at or after `expires_at`. `available()` already treats due holds as released, so money is never wrongly blocked, but the `HoldExpired` record (and any event built on it) appears late. The server phase MUST call `Ledger.expire_due(now)` on a timer, through the store so the records are saved durably. Until then this is a documented limit; Phase 3 does not build it.

## D18. Memory facts that drive Phase 3 (measured, 2026-12-30)
Ledger memory is about 1 KB per journal record, linear in ops. The journal copy is about 44% of it. `audit()` replays into a second ledger and about doubles peak memory. `/usr/bin/time -l` on `blood test` mixes two processes: RSS is the test child, "peak memory footprint" is the `blood` driver. Details in docs/phases/phase-3.md section 0.

## D19. Storage lives in `pkg/ledger_store`; `ledger` stays pure (Phase 3)
`ledger_store` depends on `ledger`, `money` and `bsqlite`; `ledger` still has `caps: []` and depends on `money` only. The store has no way to hand out a mutable ledger (`Store.ledger` is a read-only view), so every change goes through a store command that saves first and answers second.

## D20. One command = one storage transaction, receipt only after commit
A command runs on the in-memory ledger, the ledger lists the records it produced (`Ledger.pending`: any hold expiries it caused plus its own record), and the store writes ALL of them in one `transaction_immediate`. Only after the commit returns does the caller get the receipt. A refused command that still expired holds on the way saves those expiries in their own transaction before the refusal is returned (D14 says that is time passing, not the command). A replayed idempotent command writes nothing.
The idempotency key is inside the same record as the money movement, so after any crash exactly one of two things is true: the commit happened (a retry is answered "replayed") or it did not (nothing moved; the retry runs once).

## D21. Journal table, hash chain, nothing is ever updated or deleted
`journal(seq, cmd, idx, n, payload, chain)`. `payload` is `Record.encode` (own version byte). `chain = sha256(previous chain, seq, cmd, idx, n, payload)`, so an altered, reordered, inserted or removed row breaks every later link. Recovery checks consecutive `seq`, complete command groups, the chain, then decodes and replays. A bad row stops recovery with a specific error (`ChecksumMismatch`, `Gap`, `CorruptRecord`, `UnsupportedVersion`, `Replay`, all carrying the row number); it is never skipped. The store contains no UPDATE or DELETE on `journal`.
Known limit (pinned by a test): deleting WHOLE trailing commands leaves a valid shorter journal and cannot be detected by the chain alone. Acknowledged commands are protected by the durable commit, not by this check. Anchoring the chain head outside the file (a signed checkpoint) is a later hardening step.

## D22. Record encoding has a format version; unknown versions stop recovery
Byte 0 of every record is the format version (now 1); a decoder for version N+1 must keep reading version 1. Golden-byte tests pin version 1. An unknown version is `UnsupportedVersion`, a malformed record `CorruptRecord`; neither is ever guessed or skipped. The decoder is strict (no trailing bytes, no oversized counts or lengths, bad bool/side/state/currency bytes refused).

## D23. Durability settings, verified at open
WAL, `synchronous=FULL`, `fullfsync=ON`, `locking_mode=EXCLUSIVE`. After setting them the store reads each one back and refuses to open (`NoDurability`) if any differs. Measured on this Mac (Darwin, bsqlite 0.1.0, 200 single-row commits): sync OFF 0.3 ms/commit, rollback journal + FULL ~19 ms, WAL + FULL ~0.5 ms, WAL + FULL + fullfsync ~4.5 ms. The cost rises with each stronger setting, which shows the flushes are really issued; it does NOT prove the drive's media honours them (only a power pull would). `fullfsync` makes macOS ask the drive to flush its own cache (F_FULLFSYNC).

## D24. One writer per ledger: the OS lock
`locking_mode=EXCLUSIVE` plus a write transaction at open means a second process gets `Busy`, reported as `Locked`. Checked across real processes (the crash script starts a second writer while the first is alive: always refused) and the lock is released when the holder dies by `kill -9` (the next open succeeds immediately, every round). So no lock file was needed. Same-process double opens are NOT a valid test (POSIX locks are per process).

## D25. A failed write stops the store
If a commit does not succeed, the command returns `Disk` with no receipt, SQLite rolls the transaction back, and the store marks itself failed: memory is ahead of disk, so every later command returns `Failed` until the store is reopened, which rebuilds memory from disk. After such a failure the disk holds the state before or after the command (a failure can come after the data was written), never half; a retry of the same key then moves money exactly once. Tested with injected write errors on a simulated disk.

## D26. 3a: the in-memory journal is dropped; history is read from disk
A ledger built with `Ledger.new_streaming` keeps only unsaved records in memory (`pending`, `mark_saved`, `restore`). `audit()` on such a ledger refuses (`JournalNotKept`) instead of passing without evidence; `Store.audit` runs `audit_state` and then streams the journal from DISK through `JournalAudit` into a fresh replay ledger. Balances at any time, paging, reversals of old transactions and idempotency all still work because the derived state stays in memory (tested against a plain in-memory ledger before and after a restart). Cold history (3b) is NOT done.

## D27. Crash testing method and its limits
`tools/crashtest.sh`: a writer applies seeded commands (each a pure function of seed and index, so it can be regenerated and retried with the same key) and prints `I i` before and `A i ...` after each receipt; the script `kill -9`s it at random moments (every 10th round during start-up/recovery), restarts, and checks that every acknowledged command is still there, that the in-flight command is whole-or-absent and moves money at most once when retried, and that the audit (state + journal read from disk) passes. `kill -9` proves process-crash safety (data already handed to the OS survives). Power loss is covered separately on a simulated disk that cuts at every file-system operation with sector reordering, tears and loss of unsynced data. Neither proves the real drive obeys fsync.

## D28. Outbox room (Phase 6), not built
`settle` writes "the command's rows" in one transaction. The outbox will add its rows to that same transaction (a second INSERT in the same closure); nothing else about commit, recovery or the receipt rule changes. No outbox table or event type exists yet.

## D29. The provider interface is a Blood `service` with a `layer` per provider
Probed three ways (2026-12-30). A TRAIT is strictly pure (a trait method cannot declare `needs`), so Razorpay and Stripe, which need the HTTP service, could not implement it. A struct of functions cannot work: stored closures cannot capture, so the simulator could not hold state. A `service` with layers works: one `Provider` service; `Sim(name)` is its simulator layer; real providers will be layers that `need` the HTTP service. Two providers in one program: each call is made inside `provide { <layer> } { ... }`, so a router picks one per call; the inner `provide` replaces the outer one for that call. The simulator keeps its state in a separate shared `Worlds` store (a `Shared<Mutex<..>>` created inside its layer, the pattern std's own tests use), which outlives each inner `provide`, so state persists across calls and several named simulated providers coexist (tested: the same suite on `sim-a` and `sim-b` in one program, neither disturbs the other).
Gotchas: layers cannot `defer` a linear handle; a layer `let` must be a direct call; `priv` methods are file-private, so cross-file helpers are `pub` or free functions.

## D30. One state machine, one function that changes a payment
`PaymentState.can_go` is the only table; `Payment.apply(payment, event)` is the only code that changes a payment, and the simulator changes its own payments through it too, so it cannot produce a state the machine forbids (`bad_events` must be 0, tested). The table is in docs/phases/phase-4.md. Money states (captured, partially_refunded, refunded) never go to failed or cancelled; refunded and cancelled are final; several partial refunds in a row are allowed.

## D31. Late success must never be silent
A payment marked failed that the provider later confirms (typical with UPI) moves failed -> authorized or captured ONLY on a provider-confirmation event; the payment is flagged `late_success`; `apply` answers `LateSuccess`; `payments.handle` returns the capture posting together with a review note. A success after `cancelled`, money later reported failed or cancelled, over-refunds, amount or currency mismatches and similar contradictions answer `Conflict`: nothing is applied and a review note is returned. `Outcome.needs_review` is true for exactly those two. Duplicate (already known), Stale (older than what we know), NeedsEarlier (depends on an event not seen yet: keep it and retry) and Noted (a failed refund) change nothing and need no review.

## D32. Events converge
Any delivery order and any duplication of a valid event set ends in the same payment (tested over 400 shuffles, and end to end against the simulator over many seeds and all four delivery modes). To make that true an authorization that arrives AFTER its capture is still recorded (never dropped), and refunds and disputes are tracked by their own ids, so two different events about the same refund or dispute count once.

## D33. Ledger keys come from provider, payment and refund or dispute id
`pay:<provider>:<payment>:capture`, `...:refund:<refund>`, `...:dispute:<dispute>:lost`; never the event id. Two different events about the same capture or refund build the same key; the ledger turns the second into a no-op, and the same key with a different amount into `IdempotencyConflict` (which is surfaced, not swallowed).

## D34. Chart of accounts and accounting treatment (no fees yet)
Captured money is an asset owed by the provider (`asset:provider_receivable:<provider>:<CUR>`), not cash. Capture: Dr receivable, Cr `income:sales`. Refund: Dr `contra:refunds`, Cr receivable. Lost dispute: Dr `expense:chargebacks`, Cr receivable. None of these accounts forbids a negative balance (a refund can be recorded before its capture is posted; the ledger records the truth). Settlement and fees (Phase 18) will move the receivable to the bank and add a fees account without changing these rules. Recovery: `postings_for_state(payment)` returns every posting a payment implies; posting all of them is always safe.

## D35. Disputes are a separate minimal record
open -> won | lost, with an amount. Refunded + lost + open dispute amounts never exceed captured (an open dispute holds its money). The full dispute flow (evidence, deadlines, fees) is Phase 21.

## D36. After an unknown timeout: retry with the SAME key on the SAME provider; "not found" proves nothing (amended 2026-12-30)
The original D36 said `find_payment` returning None meant the create never happened. That is WRONG for real providers: a request may still be executing, and Stripe's search is eventually consistent (and not available in India). Corrected rules: after `Unknown`, the only safe step is a retry with the same idempotency key on the same provider; never a new key; never failover; a lookup that finds nothing is "not seen yet", never "does not exist". `find_payment` will report how it looked (`Authoritative` or `Eventual`). Phase 4's simulator and suite assert the old rule and are corrected in Phase 5 (see docs/phases/phase-5.md section 1). Errors still carry `Certainty`: `NothingCreated` only when the provider itself answered with a refusal; a timeout is always `Unknown`.

## D37. One shared provider suite
`providers.run_all(Fixtures)` runs 11 contract cases through the `Provider` service only; provider-specific values (a decline amount, timeout amounts, recorded webhook bodies, the signatures) come in as `Fixtures`; a case without its fixture is skipped and reported as skipped. The simulator passes it; Razorpay and Stripe will run the same suite in test mode and against recorded responses.
