# NOTES — Blood gaps, workarounds, time spent

## Phase 0 (2026-12-30)
- Blood 0.0.27 installed at ~/.blood/bin. Probed with a throwaway package outside this repo.
- GAP: no QR encoder package. Plan: write our own (pure Blood) in `upi`.
- GAP: `pdf` package reads/splits/merges only; cannot create a PDF. Plan: own minimal PDF writer in `invoices` (Stage 3).
- GAP: no CSPRNG-backed/audited crypto on macOS: `crypto.openssl` is Linux-only; only pure layer is `crypto.Unaudited`.
- NOTE: `blood pkg add` with Net/Fs deps needs explicit `--caps` flags and transitive `Grant`s.
- NOTE: tests that use `?` or `provide` must live in `*_tests.blood` files.
- NOTE: syntax is v0.0.27: no `let mut`, no `.bytes()` on str (use `std.bytes.of_str`), typed literals (`7i64`) where inference fails.

## Phase 1 (2026-12-30)
- QR: chose adonm/blood-qr (736 lines) over B-Kingston/bqr (~27.6k lines). Works unmodified on 0.0.27 although it targets 0.0.26. See docs/decisions.md D8.
- HTTPS: `blood run tlscheck.main` GETs https://example.com/ and works (`ok=true bytes=577`). The `tls` package is labelled unaudited; wiring is in D9.
  - NOT PROVEN: that certificates are verified. Negative controls were inconclusive: expired.badssl.com and self-signed.badssl.com gave "timed out during connect" (curl reaches self-signed.badssl.com, so it may be a Blood connect quirk with those hosts), wrong.host.badssl.com gave TLS alert 40 at ServerHello. Must be resolved before trusting Razorpay/Stripe TLS in Phase 5.
- Wiring the HTTP client needs five things in one `provide`: Host, PoolTasks, DnsLookup, a Tls layer, Client.Live; each was found by following compiler errors (no docs page for it in the skill).
- Syntax lessons: `str` has no `+` (use `"${a}${b}"` or Bytes.push_str); helper functions that push into a `Bytes` need `mut` params and `mut` at the call site; struct fields built from params need `move` params; slices of `str` are views and must be `.clone()`d if kept; `blood lint` flags `.clone()` on literals.
- BSD sed has no `0,/re/` form; use python for one-off replacements.
- `blood test` caches verdicts by content; "cached=N" means unchanged code, not skipped.
- `blood build X.main` writes the binary into the current directory (202 KB for the qrdump tool, debug-default); removed, gitignored.
- Time: roughly one session for Phase 1; the largest costs were HTTP client wiring and the QR review/verification.

## Deferred by the user (2026-12-30)
- TLS certificate verification check: do it at the START of Phase 5 (Razorpay/Stripe clients), before any provider call. See Phase 1 notes for the inconclusive negative controls.
- Linux testing: before the first release (end of Stage 2). Everything so far was only run on macOS (Darwin, Blood 0.0.27).
- QR size limit (versions 1-9, level L, 230 bytes): accepted for now.

## Phase 2 (2026-12-30)
- No capability gaps in Blood for this phase. `std.u64.mul_wide` / `div_rem_wide` (Phase 1) and `std.SecureMap.with_key` (this phase) did the heavy lifting. `SecureMap.new` needs `std.sys.Random`; `with_key` keeps the ledger pure.
- `blood test` runs tests natively; `--release` is much faster for big runs. `-k TEXT` filters by name, `--skip-tag slow` skips tagged tests. Tags can be repeated on a test (`@tag("slow") @tag("million")`).
- Test files can tamper with `priv` fields of types in their own namespace; used on purpose to prove the audit catches corruption.
- verify model checking fits well: `impl verify.Model<S, A> for M` + `impl verify.Sut<S, A> for T`, `verify.spec<M,S,A>(model)`, `sp.explore(opts)`, `sp.conform(g, mut sut, opts)`. impls must not repeat `from {}`. Conformance also checks the state after a REFUSED action, so a refusal that has a side effect (our lazy expiry) must be modelled as a state change.
- Gotchas hit: slices (`[T]`) have no `Show`; `x ?? y == z` needs parentheses; integer literals in `let n = 0` that are later compared need a type (`let n: u64 = 0`); `blood lint` wants clones of `str`/`Record` removed when passed to read-borrow params, but a clone IS needed when a struct literal moves a field out of a borrowed struct.
- Process lesson (mine): I waited on a background job with `pgrep -f "<pattern>"`, which matched its own shell, so the wait never ended even though the job had finished long before. Use `pgrep -x`, a pid, or a status file.
- Time: one long session; the most time went to the random driver (and to the wait above).

## Phase 3 prep (2026-12-30)
- The 2.08 GB RSS vs 288 MB footprint mismatch is two processes (test child vs `blood` driver), not a measurement error in the ledger. Do not quote the footprint for tests.
- A probe package needs a workspace that contains both the probe and its path deps (copy packages into a scratch workspace); a dep outside the workspace is refused, and `test_deps` need `blood pkg lock`.
- No `as` casts in 0.0.27; use `.to_i64()` / `.to_u64()`.
- Memory numbers are in docs/phases/phase-3.md section 0. Scratch probe is outside the repo.

## Phase 3 (2026-12-30)
- bsqlite 0.1.0 works for our needs. `open_rw` + `PRAGMA journal_mode=WAL / synchronous=FULL / fullfsync=ON / locking_mode=EXCLUSIVE` all take effect and read back. A second PROCESS gets `Error.Busy`; the OS lock is released on `kill -9`. Time to first working store: short; no Blood gap found.
- Fault injection and power-loss tests are possible only because Blood ships `std.sim` (SimDisk/SimFs, `sim_fs_cut_sweep`); bsqlite's own `dst_cut_tests` showed the pattern. Source is in `~/.cache/blood/v1/pkgs/<hash>/`.
- bsqlite API facts: `query` is read-only (use `exec` for DDL/DML, `exec_params` for binds); `Database` and `std.test.TempDir` are linear, so every `?` between open and close needs a `try` + close (tests are written as `let r = try {...}; close; r?`); `transaction_immediate` takes a closure `{ mut d => ... }`.
- Blood syntax lessons: no `as` casts (use `.to_i64()`/`.to_u64()`, bit casts); function types cannot carry `needs`; `Process.exit` returns `()` (not never) and needs the `Process` cap; catch-all arms over several error types can only ignore or `fail e`; `std.text.lines/split/parse_u64`, `std.rand.splitmix_word`; `std.sys.write_text`; `lint` flags `.clone()` on read-borrowed args, unmarked Copy structs/enums, and silent catches (including `catch { _ => 0 }` fallbacks, which I replaced with report-and-exit).
- Measuring memory: `/usr/bin/time -l` on `blood test` reports the test child's RSS but the `blood` driver's footprint/cycles. Measure standalone binaries instead.
- Mistake worth remembering: my first crash-check flagged the un-keyed `expire_due` as "moved money twice"; the checker was wrong, not the store. The checker now treats un-keyed commands by "journal unchanged on the second call".
- Time: one long session. Most went to the linear-type test plumbing, the crash harness, and getting the simulated-disk target to compile.

## Later items from the user (2026-12-30, Phase 3 accepted)
- **Before Phase 26 (load test):** revisit 3b (cold history on disk) and the audit memory spike (audit is about 3x running size at 1M commands).
- **Phase 9:** revisit the ~4.5 ms durable commit cost. Consider grouping several commands into one commit, but ONLY if every receipt is still returned after the commit that contains it.
- **`Store.open_unsafe_fast` must be unreachable from the server and from any normal configuration** (no config flag, no env var, no CLI option). Today only `tools/crashwriter` calls it. Consider removing it from the public API or compiling it only into tools before the server exists.
- **Linux check before Phase 9** (the demo will be hosted on a Linux server): build; the full test suite; the lock test (second writer refused, lock freed after kill -9); the crash script; and confirm the durability settings work there. KNOWN RISK: `Store.configure` currently refuses to open (`NoDurability`) unless `PRAGMA fullfsync` reads back 1. `fullfsync` is a macOS setting, so on Linux the store must NOT refuse to start because of it. Fix as part of that check: keep requiring WAL, `synchronous=FULL` and the exclusive lock everywhere, but treat `fullfsync` as best-effort on non-macOS, and report what is actually in force via `Store.settings`. Not fixed yet because it cannot be verified without a Linux machine.
- Memory numbers: the 1,383 MB (Phase 3 prep probe) and 719 MB (crash tool, same code before the change) came from DIFFERENT workloads (1,364,690 vs 825,577 journal records). Compare only same-workload figures.

## Phase 4 (2026-12-30)
- The service/layer probe took the longest: trait (pure only: no `needs`), struct of closures (cannot capture) and plain `service` + `provide` were all tried; see D29. Stateful layers: `let s = std.sync.Shared.new_mutex(..)` inside the layer, state used through `with_mutex`; a `Shared` handle passed as a layer parameter is linear and cannot be released with `defer` in a layer (`unsupported construct: layer_step`), so the state is created inside the layer and persists via an outer `Worlds` provide.
- Blood facts: `priv fn Type.method` is file-private (a free `priv fn` is package-wide in practice; use `pub` for cross-file methods); arithmetic is checked, so a hash that overflows traps (use modular arithmetic); no wrapping ops used; `try { } catch { Type { .. } => .. }` can name several error types, but `try` without catch wraps only one; match bindings on enums hold copies, so clone payloads out and re-assign to mutate; `let x = linear_value` moves it; a conformance suite function can be written against a service and run inside any `provide`.
- `std.text.lines/split/parse_u64/parse_i64`, `std.rand.splitmix_word(seed, k)` (a seeded, order-independent random source) were enough for the whole simulator.
- Lint reminders: `.clone()` on string literals and on read-borrowed arguments is flagged; `std.mem.take(mut v)` instead of clone-then-clear.
- Mistake worth remembering: my first convergence design stored `authorized = captured` when a capture arrived before its authorization, which broke convergence under reordering (the late authorization was dropped as stale). Fix: `authorized` is 0 until reported, and a late authorization is recorded. I caught it while designing the convergence test, before running it; the test then proves the fix.
- Time: one long session; most went to the interface probe, the shared suite (each case fought `fails` typing) and the exit demo plumbing.

## For Phase 6 (events and outbox), from the user, 2026-12-30
- Save review notes (late success, conflicts, unrecognized values) and `NeedsEarlier` events DURABLY (they are in memory in `payments.Tracker` now); a restart must not lose a review or a waiting event.
- Late and out-of-order events must not fail because ledger time cannot go backwards (`TimeWentBackwards`, D13). A posting made for an event that happened earlier than the ledger's last record must use the time it is POSTED (at least `ledger.last_time`), with the event's own `occurred_at` kept in the memo and in the saved event. Add a test: an old event arriving after newer postings must still post.
## For Phase 21 (disputes), from the user, 2026-12-30
- A real dispute can arrive AFTER a refund (Stripe's own test docs create one for the unrefunded remainder of a partially refunded payment). Decide how to RECORD it instead of only flagging a conflict: the Phase 4 rule (refunds + lost + open disputes never exceed captured) rejects a dispute that, together with refunds, exceeds the captured amount; a real provider may still send it. Needs a recorded-but-flagged dispute state and an accounting rule for the overlap.
## From the Phase 5 research (2026-12-30)
- Stripe search is not available in India and lags up to a minute; Stripe's list API has no metadata filter. Razorpay documents no idempotency header except for refunds (`X-Refund-Idempotency`), no void/cancel, no id lengths, no webhook timestamp. Razorpay payments are created client-side (Checkout); the server can only create orders and fetch/capture/refund payments.
- Stripe test token `pm_card_chargeDeclined` was not found in the docs; documented are `pm_card_visa_chargeDeclined` and `pm_card_visa_chargeDeclinedInsufficientFunds`. Stripe dispute ids are `du_`, not `dp_`.

## Phase 5 (2026-12-30)
- TLS gate PASSED (docs/phases/phase-5.md section 0). The deferred Phase 1 item is closed. Blood's `std.sys.TlsRoots` service can be replaced by a layer (a PEM file) so a client trusts exactly what a test wants; `http.ClientFetch(allow_private_ips: true)` is only for the local gate.
- Blood facts: `trait` methods cannot declare `needs` (traits are pure), so a capability-bearing interface is a `service`; a layer cannot hold a linear `Shared` handle with `defer`, so state is created inside the layer; `Shared<Mutex<T>>` + `with_mutex` is the stateful-layer pattern; `std.json.Cursor` (`opt_str`, `opt_i64`, `opt_field`, `next_elem`, `raw`) reads JSON without a schema but only validates what it touches (truncated JSON fails when a field is read); `r#"..."#` raw strings are handy for fixtures; no `str.slice`, use `s[a..b]`; `std.bytes.of_str` returns `Vec<u8>`; `.lower()`/`.upper()` not `to_lower`; priv methods are file-private; `Clock.Test` starts near zero, advance it for wall time; checked arithmetic traps on hash overflow.
- Found by testing: long provider ids overflowed the 256-byte ledger memo (D46); `json_object` only checks the first token; my first Razorpay error mapper checked "authorized"+"capture" before "must be equal" and called an amount mismatch a state error (a planted-bug style test caught it).
- Unverified until a live run (see phase-5.md Deviations 3): Razorpay list parameters and payment-link `reference_id` filter, Stripe's error type for key reuse, `rzp_test_`/`rk_test_` prefixes, endpoint-level idempotency for Stripe.
- Process: two research agents read the providers' docs (Stripe, Razorpay); their reports are summarised in phase-5.md and the code comments; both said where the docs are silent and I did not fill those gaps by assumption except where listed above.
- Stripe availability: its search is not available in India (docs); whether Stripe serves your entity for live mode is a live-readiness item.
- Time: very long session: the TLS gate, interface changes ripple (every Event literal), Stripe and Razorpay clients, fixtures and tests, mutation runs.

## For Phase 6 (from this phase)
- Durable storage of the `payments.Tracker` (payments, aliases, waiting events) as well as review notes; event-id de-duplication is mandatory for Razorpay (no timestamp in its signature).
- The webhook HTTP endpoint does not exist yet: `parse_webhook` takes a `WebhookRequest` (raw body, headers, our clock); an endpoint must pass the RAW body, never a re-serialized one, and must answer 2xx for `Ignored` and `Unrecognized` events after storing them.
- Unrecognized provider values (`Parsed.Unrecognized`) must be stored and surfaced to a human.
## For Phase 9 / before live
- First live test-mode run (Razorpay keys when you have them): `blood run livecheck.main -- razorpay`; record real responses as `recorded` fixtures and confirm the items listed under "Unverified".
- Stripe: server-side confirmation with a test PaymentMethod so the shared suite can run its payment cases.

## Linux (owner's report, 2026-12-30)
The owner ran the Phase 4 code on Linux with Blood 0.0.27: 195 tests, the Stage 1 demo and a 20-round crash test passed. Still planned before Phase 9: the FULL Linux check on the final code (build, all tests, the lock and crash scripts, the TLS gate, and the durability settings: `Store.configure` still refuses to open unless `fullfsync` reads back 1, which is macOS-only; relax that to best-effort on non-macOS). Phase 5 added packages (HTTP, TLS, crypto) that have not been run on Linux at all.
## Stripe server-side confirm (2026-12-30)
Docs confirm a PaymentIntent can be created and confirmed server-side with a test PaymentMethod such as `pm_card_visa` (`confirm=true`, `payment_method`, and `automatic_payment_methods[allow_redirects]=never` so no return URL is needed). Built as an opt-in config (`Config.with_test_payment_method`, only `pm_card_*` ids accepted; raw card numbers refused) and used by `livecheck stripe`. Not documented, so to confirm on a live run: whether `pm_card_visa` can ever return `requires_action`; the exact status code of a declined create+confirm (we map any 402 card_error carrying a payment_intent to Declined/ObjectCreated). The Stripe decline case stays skipped in the shared suite because it picks a decline by amount, and Stripe picks it by PaymentMethod (`pm_card_visa_chargeDeclined`).

## Phase 6 (2026-12-30)
- Blood facts found: a struct or enum literal inside an `if`/`assert` condition needs parentheses; `try { x? }` wraps exactly ONE error type, so a function that fails with two must map one of them first; a `str` has no `+` (interpolate); `for id in 1..20` makes a u64 range (write `20i64` for an i64 parameter); `Bytes` exposes `view_of()`, not `view()`; linear values (a `Hub` holding a `Store`) must be closed on every exit path, so a helper that can fail after opening must close and re-fail; `provide { std.sys.Host }` inside a function needs `.Tty` unless the function names the capabilities it uses; macOS has no `timeout` command (the crash script uses `sleep` + `kill -9`).
- SQLite behaviour: `INSERT ... SELECT ... WHERE NOT EXISTS` gives idempotent review rows; a unit of work runs its statements at commit, so statements that refer to rows inserted earlier in the same unit use sub-selects (`(SELECT max(id) FROM steps)`).
- Blood's default HTTP client already refuses private and obfuscated addresses (probe table in docs/decisions.md D58); BloodPay's checks are a second layer.
- Stripe test declines: the docs confirm `pm_card_visa_chargeDeclined` and `pm_card_visa_chargeDeclinedInsufficientFunds`; `pm_card_chargeDeclined` (without `visa_`) is NOT on the docs page and is not used.
- Not done on purpose: the HTTP server that calls `Hub.receive`/`sweep`/`deliver_due` on a timer (Phase 9); the full Linux check (planned before Phase 9); `fullfsync` stays macOS-only and must not stop the store starting on Linux.
- Time: long session; most of it was the unit of work + migration with power-cut sweeps, the SSRF address tables, and the Hub with its tamper and mutation tests.

## Phase 7 (2026-12-30)
- Blood `http`: routes with `BodyPlan.Worker` run on a worker pool (503 + Retry-After when full); `BoundServer.bind` + `ServerHandle.shutdown` give graceful drain; signals via `std.sys.Signals.wait`. The in-process harness (`http.TestServer`) has no worker lane: worker routes run inline through `Exchange.handle`, so the production layer and the test share one `process` function. A TRAP in a handler exits the whole process (101).
- Blood facts: a linear Hub can live in `Shared<Mutex<Option<Hub>>>` shared with tasks (a layer with `defer` releasing it through `release_mutex_with`); to use it inside `with_mutex` take it out with `match move o` and put it back in every arm; closures passed to `with_mutex` may call helper fns that need `std.sys.Fs`, but a generic `on_hub(f)` helper does not work (the closure cannot carry `needs`), so the lane is a service with a command enum; `std.json.Cursor.opt_field` on a MISSING key can run on into the following sibling objects (the OpenAPI test reads operation text instead); layers must be provided in `main`/`test`, not in helper functions; `try` over a call that fails with two error types needs `let x: Option<T> = try ...`; a `fn` value cannot call services.
- Bugs found by this phase's tests and fixed: (1) since Phase 4 `Tracker` kept an event that stayed waiting TWICE for every retry (waiting events multiplied; a crash test showed hundreds of 'duplicate' outcomes); (2) the same alias recorded by a sweep and by an accepted intent violated a UNIQUE constraint, which poisoned the Hub (the server answered 500 until restarted, and again after the restart); (3) no index on `event_outcomes(step)` made opening quadratic.
- Not done: Stripe and Razorpay are not reachable through the API (only the simulator); the full Linux check is still planned before Phase 9; an HTTP-level check of graceful shutdown under load; compaction of the simulator journal.

## Before Phase 9 (from the user, 2026-12-30, Phase 7 accepted)
- Wire Razorpay and Stripe TEST mode into the server before Phase 9: provider choice per request, keys and webhook secrets from environment variables only (never asked for in chat), `POST /webhooks/stripe` and `POST /webhooks/razorpay` (all headers passed to `parse_webhook`), offline tests with the replay transport, live checks only when the owner sets keys. Planned in docs/phases/phase-8.md section 1.
- Early Phase 8 fixes: a declined payment must show as failed (and `?state=failed` find it); the simulator journal must not grow while idle; a constraint error on one request must not poison the Hub; an automated graceful-shutdown test; README (the second terminal also needs BLOODPAY_API_KEY).

## Phase 8 (2026-12-30)
Dashboard + demo shop. Blood facts found:
- A layer's needs go on its header; a non-entry function that provides a layer must hold the service. Layers (`Ext.With`, `Clock.Test`, `Replay`) are provided in `main` / `test` bodies, not helpers.
- `default Layer` on a service does NOT make nested test provides optional; every `provide { Lane.Hub(...), ... }` in tests needed `Ext.None`.
- `try { Svc.op()? }` already yields a Result: adding `catch { e => Result.Err(e) }` double-wraps it.
- `std.sys.Host` and `std.sys.Clock.Test` cannot be in the SAME provide (ambiguous), but nest fine.
- Linear `d` (TempDir) plus an earlier `?` fails the "must be consumed" check: do the fallible work first or use `let x: Option<T> = try ...`.
- bsqlite rejects a correlated NOT EXISTS over two columns (two queries and a loop instead).
- Stripe's client refuses an idempotency key older than the clock allows: tests using fixed timestamps need `Clock.Test` advanced to that time.
Stripe/Razorpay wiring: DONE for the server (env vars only, offline tests for Stripe through the API with a signed webhook; Razorpay uses the same `Ext` path and is covered by its package tests, not by a second server test). Not done: any live call. Needs the owner's test keys and `livecheck`.
Live-readiness additions: no Secure cookie flag on http; no login rate limit; the demo token is only for demo mode.
