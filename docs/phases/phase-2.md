# Phase 2 — Ledger in memory (Stage 1, step 2)

> WARNING: Blood is pre-alpha; its crypto and TLS are unaudited. BloodPay is for testing, learning and demos only.

Status: **DONE — see Result at the bottom.** Plan approved by the user with all six defaults, plus two additions (below).

## Goal
A correct double-entry ledger that lives entirely in memory: accounts, balanced transactions, reversals, idempotency, two-phase holds, balances at any time, and a checker that proves every rule after any sequence of operations. It depends on `money` only: no bsqlite, no files, no network, no clock.

## Key design: state is a replayable journal
The ledger never edits anything. Every successful command appends **records** to an ordered journal (`AccountOpened`, `TxPosted`, `HoldPlaced`, `HoldPosted`, `HoldVoided`, `HoldExpired`), and the current state is exactly what you get by replaying the journal from empty. This gives us:
- append-only by construction (no edit or delete API exists; fields are `priv`);
- Phase 3 (durable) only has to save each command's records in one storage transaction and replay them on startup, so the core never learns about bsqlite;
- a strong test: `replay(journal) == live state` after random operations.

## Scope (package `pkg/ledger`, `caps: []`, depends on `money` only)

**Accounts.** `open_account(code, currency, normal_side, no_negative)`. `code` is a caller-chosen unique string (e.g. `"customer:42"`); the ledger assigns a sequential `u64` id. An account has one currency. `normal_side` is Debit or Credit, and its balance is shown positive on that side (assets/expenses debit-normal, customer funds/revenue credit-normal). `no_negative` rejects any posting that would take the balance below zero.

**Transactions.** `post(key, entries, memo, now)`. An entry is `(account, signed amount)` with debit positive and credit negative. Rules: at least 2 entries, at most 100, no zero entries, every entry's currency equals its account's currency, and **the entries sum to zero in each currency**. Ids are sequential. Posted time is the `now` the caller passes.

**Idempotency.** Every write takes a key. Same key + identical input returns the original result and changes nothing. Same key + different input fails with `IdempotencyConflict`. We store the full canonical input and compare it exactly (no hash, so no collision risk). Keys come from outside, so lookups use `std.SecureMap` (Blood's unseeded `Map` is not safe for untrusted keys).

**Reversals.** `reverse(key, tx_id, now)` posts a new transaction with every entry negated and a link back to the original. A transaction can be reversed once; a reversal cannot itself be reversed (post a fresh transaction instead). Nothing is ever edited.

**Holds (two-phase transfer).** `hold(key, from, to, amount, expires_at, now)` reserves funds: the payer's *available* balance (balance minus active holds) drops, the balance does not. Then exactly one of: `post_hold(key, hold, amount, now)` creates the real transaction (amount may be less than or equal to the held amount; the rest is released), or `void_hold`, or it **expires** when `now >= expires_at`. Hold states: Pending → Posted | Voided | Expired, and nothing leaves a final state. Expiry is applied explicitly by `expire_due(now)` and lazily whenever a hold is touched; it never depends on a real clock.

**Time.** Every command takes `now: u64` (nanoseconds, caller-supplied). Time may not go backwards (`TimeWentBackwards`). That makes "balance as of T" well-defined: `balance_at(account, t)` sums entries with posted time <= t (binary search on a per-account index).

**Queries.** `balance`, `available`, `balance_at`, `get_transaction`, `get_account` by id or code, `entries_for(account)` with `limit`/`after` paging.

**Checker.** `Ledger.audit()` recomputes everything from the journal and returns the first violated rule, or ok: every transaction sums to zero per currency; total debits == total credits per currency across the whole ledger; every entry's account exists with matching currency; stored balances == fold of entries; no `no_negative` account is negative; every hold is in a legal state, and active holds never exceed what the payer could cover; each idempotency key maps to exactly one result; each transaction is reversed at most once.

## Errors (one enum)
`AccountExists, UnknownAccount, UnknownTransaction, UnknownHold, CurrencyMismatch, Unbalanced, TooFewEntries, TooManyEntries, ZeroEntry, InsufficientFunds, IdempotencyConflict, AlreadyReversed, CannotReverseReversal, HoldNotPending, HoldExpired, AmountExceedsHold, TimeWentBackwards, Overflow`.
A failed command changes nothing (checked by test: the journal is unchanged after every error).

## Tests (SPEC section 7 mapping)
- Unit tests for every command and every error above, with exact expected balances.
- **Rule 2 (balanced):** property test with random multi-entry, multi-currency transactions; `audit()` after every operation.
- **Rule 3 (idempotency):** same key twice moves money once; same key different input errors; key reuse across different commands errors; retry after a failed command with the same key behaves consistently.
- **Rule 6 prep (crash safety):** `replay(journal) == live state` for random histories (the real crash tests are Phase 3).
- **Holds:** unit tests plus a `verify` model check of the hold state machine (Pending/Posted/Voided/Expired, partial post, expiry), if the `verify` Model API fits; if it does not, I will say so in NOTES.md and use a property test instead.
- **Time travel:** `balance_at` agrees with a naive recomputation for random histories.
- **Failed commands are no-ops:** random operations including invalid ones; invalid ones leave the journal and balances unchanged.
- **Scale check:** a random-operation run (default 100,000 operations, every rule audited at intervals). The full 1,000,000-operation run is a Stage 1 exit criterion; I will include it as a tagged slow test and report the measured time, no invented numbers.
- Mutation checks on the balance rule, the idempotency check and hold expiry, as in Phase 1.

## Files created
```
pkg/ledger/package.blood      # deps: money (Path), test_deps: verify
pkg/ledger/types.blood        # Account, Entry, Transaction, Hold, Record, Error
pkg/ledger/ledger.blood       # Ledger state + open_account, post, reverse
pkg/ledger/holds.blood        # hold, post_hold, void_hold, expire_due
pkg/ledger/query.blood        # balances, balance_at, paging
pkg/ledger/audit.blood        # audit + replay
pkg/ledger/*_tests.blood
docs/decisions.md             # new entries D10+
```
No other folders. No bsqlite, no providers, no server.

## Decisions I need from you (my default in bold)
1. **Partial capture of a hold:** allowed (post less than held; rest released), like a card capture. Alternative: must post the full amount.
2. **Reversals vs "no negative balance":** a reversal still must respect `no_negative` and fails with `InsufficientFunds` if it would break it. Alternative: reversals may override it (accountants sometimes need that, but it weakens the rule).
3. **Time may not go backwards** (strict non-decreasing). Alternative: allow back-dating and compute `balance_at` by scanning (slower, weaker guarantees).
4. **Sign convention:** debit positive / credit negative inside entries, balances shown on the account's normal side.
5. **Ids:** ledger-assigned sequential `u64` plus a unique caller `code` for accounts.
6. **Limits:** 100 entries per transaction.

## Not in this phase
Disk storage, crash tests, providers, payments/refund state machine, simulator, multi-ledger or sharding.

## Done when
`blood check`, `blood lint` (0 findings) and `blood test` pass; `audit()` holds after 100,000 random operations (and the 1M run is measured and reported); planted bugs in the balance rule, idempotency check and hold expiry are caught by tests; replay equals live state; docs updated. Then I stop and report.


## Approved additions (user)
1. A posted hold can never exceed the held amount (`AmountExceedsHold`).
2. Expired holds free their money before any later command checks a balance (every command runs `expire_due(now)` before validating; `available()` also treats due holds as released).

## Result (2026-12-30)

| Check | Result |
|---|---|
| `blood check` / `blood lint` | ok / 0 findings |
| `blood test` (everything except the 1M test) | 106 passed, 0 failed (money 29, upi 15, qr 9, ledger 53) |
| Ledger tests | 47 unit, 3 random + 1 slow 100,000-op random, 2 model-check, plus 1 slow 1,000,000-op test |
| Planted bugs | 9 rule-breaking mutants in the ledger: 8 caught by the tests immediately; the 9th (disable the time check in `begin`) was not, because the same check also exists in `expire_due` and `apply_record`; with the first two removed it is caught. 3 hold mutants also caught by the model check alone. |
| Model check (`verify`) | the hold lifecycle (clock, full / partial / over-post, void, competing spend) is explored exhaustively and the real ledger conforms on every edge |
| 1,000,000 random operations | passed; balances compared with an independent shadow model after every operation, full audit every 100,000 and at the end. Measured with `/usr/bin/time -l blood test ledger -k "1,000,000" --release`: 25.6 s wall (an earlier identical run: 27.7 s and 26.9 s), max RSS 2.08 GB, peak memory footprint 288 MB (the two memory figures differ; I have not worked out why). |

What the 1M run is and is not: it is a correctness test. It includes the shadow model, the per-operation balance check, the audits, and many deliberately invalid commands, so it is NOT a ledger throughput benchmark and I am not quoting transactions per second. The proper benchmark is Stage 2 step 9.

Mix in the random driver (weights per operation): posts and multi-entry posts, deliberately invalid posts (each must fail with its own specific error), reversals (including invalid ones), holds, posting holds in full / partly / over the held amount, voids, retries of earlier commands (must return the original result and change nothing), key reuse with different input (must conflict), time going backwards (must be refused), opening accounts (capped at 64).

## Open problems
1. **Memory.** The in-memory ledger keeps the whole journal plus the state derived from it, so records are stored twice. The 1M run used roughly 2 GB resident. Fine for tests; if it matters, Phase 3 can drop old journal records once they are safely on disk.
2. **Expiry is lazy.** A hold is recorded as expired the next time any command (or `expire_due`) runs at or after `expires_at`; until then `available()` already treats it as released. The server will need a periodic `expire_due(now)` so expiries appear in the journal promptly.
3. **Refused commands can still expire holds.** By design (your rule 2); documented in D14. It means "a refused command changes nothing" has that one exception.
4. **Idempotency keys are never forgotten** (they are part of the replayable state). A real deployment will want a retention policy; out of scope here.
5. **Audit cost.** `audit()` is O(everything) and replays the whole journal; it is for tests and on-demand checks, not for every request.
6. The crash tests, storage, and `Ledger` persistence are Phase 3 (not started).
