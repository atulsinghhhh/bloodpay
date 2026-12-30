#!/bin/zsh
# SPEC rule 7: no secret is ever committed. This repository is not a git repo, so this scan is the guard.
# It looks for strings shaped like real provider keys anywhere under the project (docs, code, fixtures,
# scripts). Deliberate fakes used by tests are recognised by words that real keys never contain
# (CANARY, Documented, dummy, abcdefgh, testsecret, ...). Exit 1 if anything else is found.
cd "${0:A:h:h}" || exit 2
PAT='(sk|rk|pk)_(live|test)_[A-Za-z0-9]{12,}|rzp_(live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{16,}|(AKIA|ASIA)[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
FAKE='notawebhook|anotherSecret|supersecret|CANARY|Documented|dummy|DUMMY|abcdefgh|ABCDEFGH|AbCdEfGh|testsecret|test_secret|notreal|example|NOT A KEY|xxxxxxxx|not-a-key'
hits=$(grep -rEn --exclude-dir=.git --exclude=package.lock --exclude=secretscan.sh "$PAT" . 2>/dev/null | grep -Ev "$FAKE")
if [ -n "$hits" ]; then
  echo "POSSIBLE SECRETS FOUND (values hidden; file:line only):"
  print -r -- "$hits" | cut -d: -f1,2 | sort -u
  exit 1
fi
echo "secret scan: nothing key-shaped found (deliberate fakes are allow-listed by name)"
