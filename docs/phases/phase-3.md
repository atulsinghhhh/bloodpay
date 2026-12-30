# Phase 3 — Durable ledger (Stage 1, step 3)

> WARNING: Blood is pre-alpha; its crypto and TLS are unaudited. BloodPay is for testing, learning and demos only.

Status: **3a DONE — see Result at the bottom.** Plan approved with these additions: record format version + round-trip tests; either commands return records or only unsaved records stay in memory (chosen: the second); 3a only, then decide 3b; an OS-held lock if a lock file were needed (it was not); crash tests must check every acknowledged command; report whether bsqlite flushes on macOS; corrupt or unknown-version records stop recovery. 3b (cold history) NOT started.

## 0. Memory findings (measured before planning; nothing assumed)

**Why 2.08 GB resident but 288 MB footprint?** They are two different processes. `blood test` runs the test in a child (`selected.bin`, parent = `blood`). `/usr/bin/time -l` reports max RSS including children (the test: 2.17 GB on a re-run) but "peak memory footprint", instructions and cycles only for the direct child, `blood` itself (117 MB on the re-run; 288 MB earlier). Evidence: 23.5 s of CPU but only 917 M cycles on one run; `ps` shows `selected.bin` with `blood` as parent. So 288 MB says nothing about the ledger. Use RSS for the test.

**What does the ledger use without the test's shadow model?** A throwaway probe (outside the repo, in the scratchpad; same ledger code; random posts, reversals, holds, post_holds; 1M loop iterations; release build) gave:

| Case | Journal records | Max RSS |
|---|---|---|
| ledger only, 250k ops | 341,002 | 335 MB |
| ledger only, 500k ops | 682,292 | 676 MB |
| ledger only, 1,000,000 ops | 1,364,690 | 1,383 MB |
| same, with one `audit()` at the end (1M) | 1,364,690 | 2,714 MB (footprint 3,404 MB) |
| same 1M, journal copy removed (scratch copy only) | 0 | 770 MB |

- Growth is linear: about 1 KB per journal record.
- The journal copy is about 613 MB of 1,383 MB (44%). So records ARE stored twice, but that is less than half of the use, not all of it.
- The state itself (transactions, per-account entry lists, holds, idempotency keys) is about 770 MB at 1M ops.
- `audit()` roughly doubles memory, because it replays the whole journal into a second ledger. This is the largest single spike, and it is why the test hits 2 GB.
- Not measured: how the 2.17 GB splits between ledger, shadow model and audit inside the real test. The probe workload is not identical to the test's. I am not claiming that split.

## 1. Goal
The ledger survives a crash and a restart. Every command is saved in one storage transaction. A caller hears "success" only after it is safely on disk.

## 2. Layout (money and ledger stay storage-free)
- `pkg/ledger` is unchanged in its dependencies: `caps: []`, depends on `money` only. **Keep bsqlite out of pkg/ledger.**
- New package `pkg/ledger_store` (name for you to confirm). Deps: `ledger`, `money`, `bsqlite` (official). Caps: Fs (+ Random/Clock only if bsqlite demands them). It owns the file, transactions, recovery and the lock.
- Small additions to `ledger` (still pure): (a) a way to get the records a command just added (journal index before/after), (b) `Ledger.from_records` (replay already exists), (c) a record encode/decode pair (`Record` <-> bytes) with a version byte and a checksum, kept in `ledger` because it is pure data. Needs your OK because it touches the public API.
- `ledger_store` depends on `ledger`, never the other way. `providers` and `server` do not appear.

## 3. Durability: one command = one storage transaction
- On disk: table `journal(seq INTEGER PRIMARY KEY, cmd INTEGER, n_in_cmd, kind, payload BLOB, crc)`. Append-only: the store has no UPDATE or DELETE on it. A `meta` table holds format version, hash-key seed id and a "ledger id".
- A command goes: run it on the in-memory ledger, collect the new records (expiries it triggered plus its own), write them all in ONE `transaction_immediate`, then return success. If the commit does not succeed, the caller gets an error, never a receipt.
- Commands that are refused but expired holds first (D14): those `HoldExpired` records are saved in their own transaction before the error is returned.
- A replayed idempotent command writes nothing.
- Settings: WAL mode (or rollback; chosen by test, see step 1), `synchronous=FULL`, `fullfsync` on macOS. I will read the bsqlite docs and its own durability tests first and verify these settings actually do something, not just accept them.
- Time: the ledger keeps taking `now` from the caller. The store never reads a clock.

## 4. Recovery on start
Open the file, take the lock (section 8), run `integrity_check`, read every journal row in order, verify each checksum and that each command's rows are complete, then replay through the same `apply_record`. State after restart: balances, holds, reversals, idempotency keys, last time. Any record that does not decode or does not fit stops start-up with a clear `CorruptJournal`-class error. It never skips a bad record silently.
**Retry after a crash.** The key is saved in the same transaction as the money movement, so there are only two cases after a crash. Either the commit happened (retry returns the original receipt with `replayed: true`) or it did not (nothing moved, and the retry runs once). There is no state where money moved but the key is missing.

## 5. Old records: out of memory, never off disk
Nothing is ever deleted from disk (no delete path in the store). Staged, so we measure between stages:
- **3a (in this phase): drop the in-memory journal copy.** The journal lives on disk only; memory keeps the derived state. Expected saving is about 44% by the numbers above. Audit's "replay equals live" streams records from disk in pages and builds its single second ledger; the audit's own memory is a documented limit.
- **3b (decide after 3a, your call): cold history on disk.** Move old transactions and per-account entries out of memory, reading them back from SQL for `balance_at`, `entries_for` paging, reversals and audit. Needs per-account running balance checkpoints so `balance_at` stays a lookup. This is a bigger change to `query.blood`/`core.blood`. I will NOT start it without your OK after 3a is measured.
- Whatever is dropped, these keep working and are tested: balance at any past time, reversing an old transaction, paging, audit.

## 6. Idempotency keys
Kept forever (SPEC rule 3). Key and canonical input stay in memory and are rebuilt on recovery. Memory cost is measured in 3a and written down. Retention policy stays an open problem.

## 7. Room for the outbox (Phase 6, not built)
The store's commit takes a list of "rows to save in the same transaction", used now only for journal rows. Phase 6 adds an `outbox` table and passes outbox rows through the same call. No outbox table or event type is created now.

## 8. Failure handling
- **Disk write fails** (full disk, I/O error, commit error): the command returns an error and no receipt. SQLite rolls the transaction back, so disk holds none of its records. The in-memory ledger is now ahead of disk, so the store marks itself failed: all later commands are refused until the store is reopened, which rebuilds memory from disk. No retry loop, no continuing in a state we cannot trust. Tested with injected failures (bsqlite's in-memory file system makes this possible; I will check what it can inject).
- **Two processes on one ledger:** the writer takes an exclusive lock on the file for its whole life (bsqlite `Access.Exclusive` / exclusive locking mode, to be confirmed). A second writer fails at open with a clear error. Test: start a second process on the same file and require it to be refused. UNVERIFIED so far: that bsqlite enforces this across real processes on macOS; I will prove it with a negative control first, and if it does not, use a separate lock file and log the gap in NOTES.md.

## 9. Tests (SPEC rules 2, 3, 6, 8 mapped)
1. **Unit:** save/restart/compare `Ledger.digest` for each command type; replayed key after restart; refused command; expiry records.
2. **Crash (rule 6):** a small tool `tools/crashwriter` runs random commands against a file and logs each acknowledged command. A script starts it, `kill -9` at a random moment (hundreds of rounds, seeded for repeats), restarts, then checks: every acknowledged command is present; each command's records are all there or none; no half command; `audit()` passes; every acknowledged key retried gives `replayed: true` and moves nothing; an unacknowledged key retried moves money exactly once. Also kill during recovery itself.
3. **Corruption:** truncate the file mid-record, flip a byte in a payload, zero a page, cut the WAL; start-up must report an error, never load wrong data. Negative control: the same checks must fail when the checksum is turned off.
4. **Failure injection:** write failure at each step of a commit leaves disk and (after reopen) memory consistent.
5. **Lock:** second writer refused.
6. **Memory:** repeat the section 0 probe after 3a and record real numbers.
7. **Mutants:** commit before/without the key row, drop the checksum, ack before commit: each must be caught.
8. The 1,000,000 op test must still pass (in memory), and a durable variant is run at a smaller size with its time reported, not extrapolated.
Honest limit: `kill -9` proves process-crash safety, not power-loss safety. Power loss is covered only to the extent bsqlite's own cut tests and the fsync settings do it; I will say this in the report.

## 10. Order of work (I stop after each group only if something fails)
1. Read bsqlite docs/tests; small probe: transaction, WAL/sync pragmas, exclusive lock across two processes, injected failure. Report what it can and cannot do before building.
2. Record encode/decode + checksum in `ledger`, with round-trip and corruption tests.
3. `ledger_store`: open, append in one transaction, recover, lock.
4. 3a (drop memory journal) + streaming audit.
5. Crash, corruption, failure and lock tests; mutants.
6. Docs: decisions D17+, NOTES.md, results.

## 11. Not in this phase
Outbox, providers, server, periodic expiry job, retention for keys, cold history (3b, unless you approve it), multiple ledgers, replication, backups.

## 12. Decisions I need from you (default first)
1. Package name `ledger_store`. 
2. OK to add record encode/decode + `journal since index` to the public API of `ledger` (still pure).
3. Do only 3a now and decide 3b after measuring.
4. If bsqlite does not enforce a cross-process lock on macOS: fall back to a lock file in `ledger_store`.

## Open problems carried forward as documented limits
Lazy expiry (server needs periodic `expire_due`, now a recorded requirement, see D17), refused commands may expire holds, keys never forgotten, audit is O(everything) and doubles memory.


---

## Result (2026-12-30)

### Checks
| Check | Result |
|---|---|
| `blood check` / `blood lint` | ok / 0 findings |
| `blood test --skip-tag million` | 138 passed, 0 failed (money 29, upi 15, qr 9, ledger 71, ledger_store 14) |
| Stage 1 exit run, `blood test ledger -k "1,000,000" --release` | passed, 25.9 s wall, max RSS 1.58 GB (was 2.08-2.17 GB: the audit's replay ledger no longer keeps a journal copy) |
| `tools/crashtest.sh` (kill -9) | 1,200 rounds in three campaigns, 0 failures: 150 and 800 on the build before the last lint-only edits, and 250 on the final build (a 12-round smoke run and one early run that stopped at round 13 on a bug in my checker are not counted). About 47,000 acknowledged commands across those runs, each re-checked after every kill |

### What was built
- `pkg/ledger`: record codec with a format version (`codec.blood`), streaming mode (`Ledger.new_streaming`, `pending`, `mark_saved`, `restore`), and the audit split into `audit_state` + `JournalAudit` (streamed). Still `caps: []`, depends on `money` only.
- `pkg/ledger_store` (new): `Store.open`, the commands, `Store.ledger` (read-only view), `Store.history` (paged, chain-checked reads from disk), `Store.audit` (state + journal re-read from disk), `Store.settings`, `Store.close`. `Store.open_unsafe_fast` exists ONLY so tools can build huge files; it is not crash safe and no test of durability uses it.
- `tools/crashwriter` + `tools/crashtest.sh`: seeded writer, checker, kill -9 harness. Run: `tools/crashtest.sh 200 1` (rounds, seed).

### Does bsqlite really flush to disk on commit on macOS? Which setting?
Setting used: WAL, `synchronous=FULL`, `fullfsync=ON`, `locking_mode=EXCLUSIVE`; the store reads each back at open and refuses to run (`NoDurability`) if any differs; `Store.settings` reports `wal sync=2 fullfsync=1 exclusive`.
Evidence that flushes are issued: 200 single-row commits took 56 ms with sync OFF, 3,788 ms in rollback-journal mode with FULL, 108 ms with WAL + FULL, 907 ms with WAL + FULL + fullfsync (one run each; ~19 ms, 0.5 ms and 4.5 ms per commit). Cost rises with each stronger setting, so the flush calls are being made. The crash script's real commands cost about 4 ms each (500 commands incl. refusals in 2.1 s).
NOT proven: that the drive's media obeys the flush (needs a power pull). On the simulated disk, `synchronous=NORMAL` loses acknowledged data (the power-loss test fails when I plant that), so the setting matters in the model.

### Your points
1. **Memory.** Measured (see section 0 and below). The 288 MB footprint was the `blood` driver process, not the test.
2. **Durability.** One transaction per command, receipt after commit, bsqlite only in `ledger_store`.
3. **Recovery.** Balances, holds, reversals, idempotency keys, last time all come back (tests + crash script). A retry after a crash either answers "replayed" or runs once.
4. **Old records.** Out of memory (3a), never off disk; no UPDATE/DELETE exists. Balances at any past time, paging, reversals of old transactions and audit still work after 3a: `3a:` test compares them with a plain in-memory ledger over 1,200 commands, before and after a restart, including paging every account and `Store.history` equal to the plain ledger's journal record for record.
5. **Keys** kept forever (in memory and on disk).
6. **Crash tests.** See below.
7. **Outbox room.** D28. Not built.
8. **Failed write / two writers.** D24, D25.

### Crash and corruption tests, what each proves
- kill -9 (script): every command with a receipt before the kill is still there; the in-flight command is whole-or-absent, and retried it moves money once (over the 150, 800 and 250 round runs: 1,029 saved, 117 not saved; both outcomes happen); audit passes after every restart; every 10th round the kill lands during recovery; second writer refused 170 times (21 + 57 + 57 + 35), never let in, and the lock was free right after every kill.
- Power loss (simulated disk, `sim_fs_cut_sweep`): a two-record command is cut at every file-system operation with sector reordering, tears and lost unsynced data: recovery opens cleanly, state is exactly before or exactly after, audit passes, and a command whose ack was durably recorded is never lost.
- Disk write failure (simulated, 40 injection points): no receipt, store refuses further commands (`Failed`), restart is before-or-after, retry moves money once; the test requires that some injections fail the commit and some land after it.
- Corruption: flipped byte (`ChecksumMismatch` with the row number), deleted middle row and half a command (`Gap`), unknown version and malformed record with a VALID checksum (`UnsupportedVersion`, `CorruptRecord`), a well-formed record that does not fit (`Replay`), wrong magic or format (`BadFormat`), not a database. Every one stops `Store.open`; none is skipped.
- Planted bugs, each caught: `synchronous=NORMAL`; one transaction per record; checksum comparison disabled; acknowledging before the commit (caught by the unit tests AND by the kill script).

### 3a measurements (NOTE: a different workload from the 1,383 MB figure in section 0, which came from a probe whose mix produced 1,364,690 records; here the same 1,000,000 seeded commands = 825,577 journal records, 531,008 transactions; release build; 1 run each unless stated)
| Case | Max RSS |
|---|---|
| A. Phase 2 style (whole journal in memory), no audit | 719 MB |
| B. same + `audit()` | 1,714 MB |
| C. 3a: recovery only (open the file) | 423 MB (41% less than A) |
| D. 3a: recovery + `Store.audit` (journal streamed from disk) | 1,404 MB (footprint 1,499 MB; 18% less than B) |

Recovery (open = SQLite integrity check + read all rows + verify checksum chain + decode + replay), 3 runs at 1M commands: 938 / 975 / 1,077 ms. Scaling: 207,236 records 224 ms; 413,420 records 446 ms; 825,577 records about 1.0 s, so roughly linear at 1.1-1.2 microseconds per record on this machine (measured only up to 825k records; I do not extrapolate further). `Store.audit` at 1M commands: 1.47-1.68 s. 1,000 `balance_at` queries at random past times: about 0.9-1.5 ms in total.
The file was built with `open_unsafe_fast` (23.6 s) because a durable commit costs about 4 ms; the file format is identical. I did NOT run 1,000,000 durable commits (about an hour at 4 ms).
What this says for 3b: with the journal gone, memory is about 512 bytes per journal record and is almost all derived state (transactions and per-account entry lists). Audit is now the biggest spike (about 3 times the running size). If memory matters, the next steps are cold history (3b) and a lighter audit.

### Open problems (documented limits)
1. Audit memory: replays into a second full ledger and copies entry lists, so it is about 3x the running size (D above). Not changed.
2. `expire_due` needs a timer in the server phase (D17).
3. Removing WHOLE trailing commands is not detectable by the chain (D21); anchoring the chain head outside the file is future hardening.
4. Idempotency keys never expire; memory grows with them (3b will not change that).
5. Everything was run only on macOS (Darwin) and bsqlite 0.1.0; Linux before release (already deferred).
6. The real drive's flush behaviour is unverified (needs a power pull).
7. `kill -9` almost always lands while the process waits on the flush, i.e. after the data was written; that is why the unsaved in-flight cases are only about 10%. The simulated-disk sweep covers the rest.
8. The store is a linear type: every code path must close it. Good for safety, slightly awkward for callers.
9. A refused command that expires holds writes those expiries (D20).

### Decision needed from you
Start 3b (cold history on disk) or stop here for Stage 1? My suggestion: not yet. Memory at 1M commands is 423 MB in normal running, and Phase 4 (provider interface and simulator) does not depend on it.
