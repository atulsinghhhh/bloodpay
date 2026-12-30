# CLAUDE.md — BloodPay

BloodPay is a full payments toolkit for Blood. SPEC.md has the vision and roadmap. Read it first, then read Blood's agent skill (skills/blood/SKILL.md in github.com/anomalyco/blood, branch `dev`).

## How to work
- Keep this file in the project root.
- Think about the whole vision when designing, but build only the current phase.
- Before each phase, write a short plan in docs/phases/ and wait for my OK.
- After each phase, show what works, test results and any open problems. Then stop.
- Keep modules separate. money and ledger must not depend on providers or the server.
- Record important design choices in docs/decisions.md.

## Rules
- Use Blood's standard library and official packages. Ask before adding anything else.
- Never break the rules in SPEC.md section 7. Add a test for each one that applies.
- Check official provider docs instead of guessing API fields.
- Test mode only. Never ask for keys in chat. I set them as environment variables.
- Never invent benchmark numbers.
- If Blood lacks something, tell me. Log problems, time spent and workarounds in NOTES.md.

## Commands
- Test: `blood test`
- Check: `blood check`
- Lint: `blood lint` (must report 0 findings)
- Lock deps after editing any package.blood: `blood pkg lock`
- Test one package: `blood test money`   (filter by name: `blood test ledger -k hold`)
- Everything except the million-operation test: `blood test --skip-tag million`
- Quick loop without the slow tests: `blood test --skip-tag slow`
- The Stage 1 exit run (1,000,000 random ledger operations): `blood test ledger -k "1,000,000" --release`
- Run an entry: `blood run <namespace>.main` (e.g. `blood run tlscheck.main`)
- Build a binary: `blood build <namespace>.main` (writes `./<namespace>` in the current directory)
- Toolchain: Blood 0.0.27, pinned in workspace.blood. Add `export PATH="$HOME/.blood/bin:$PATH"` if `blood` is not found.
- Independent QR scan check (macOS): `blood run qrdump.main > /tmp/dump.txt && swift tools/qrdump/decode.swift < /tmp/dump.txt`
- HTTPS smoke test: `blood run tlscheck.main`
