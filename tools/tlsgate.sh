#!/bin/zsh
# Phase 5 GATE: does Blood's HTTPS client reject bad certificates? No internet needed for the
# main part: certificates are made here and served by `openssl s_server` on 127.0.0.1.
# Usage: tools/tlsgate.sh [workdir]        (needs blood and openssl on PATH)
export PATH="$HOME/.blood/bin:$PATH"
ROOT=${0:A:h:h}
W=${1:-$(mktemp -d)}
mkdir -p "$W" && cd "$ROOT" || exit 2
blood build tlsgate.main --release >/dev/null 2>&1 || { echo "build failed"; exit 2; }
mv tlsgate "$W/tlsgate"; GATE="$W/tlsgate"
cd "$W" || exit 2
SUB='-addext basicConstraints=critical,CA:TRUE'
mkca() { openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout $1.key -out $1.pem -days 3 -subj "/CN=$2" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null; }
# leaf NAME CA SAN [extra openssl x509 args...]
leaf() { local n=$1 ca=$2 san=$3; shift 3
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout $n.key -out $n.csr -subj "/CN=$san" 2>/dev/null
  printf "subjectAltName=DNS:$san\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=serverAuth\n" > $n.ext
  openssl x509 -req -in $n.csr -CA $ca.pem -CAkey $ca.key -CAcreateserial -out $n.pem -extfile $n.ext "$@" 2>/dev/null; }
mkca ca "Gate Test CA"; mkca ca2 "Other CA"
leaf good ca localhost -days 2
leaf wrongname ca wrong.example -days 2
leaf expired ca localhost -not_before 20200101000000Z -not_after 20200102000000Z
leaf unknownca ca2 localhost -days 2
# a self-signed leaf (its own issuer)
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout selfsigned.key -out selfsigned.pem -days 2 -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost" 2>/dev/null
for f in good wrongname expired unknownca selfsigned; do [ -s $f.pem ] || { echo "could not make $f.pem (openssl too old?)"; exit 2; }; done
openssl x509 -in expired.pem -noout -enddate | sed 's/^/expired cert: /'

typeset -A PORT; p=18440
pids=()
for n in good wrongname expired unknownca selfsigned; do
  p=$((p+1)); PORT[$n]=$p
  openssl s_server -accept $p -cert $n.pem -key $n.key -www -quiet >/dev/null 2>&1 &
  pids+=($!)
done
trap 'kill $pids 2>/dev/null' EXIT
sleep 1

fails=0
# check NAME EXPECT(regex) MODE... : run the client and compare the one-line result
check() { local name=$1 want=$2; shift 2
  local out=$("$GATE" "https://localhost:${PORT[$name]}/" "$@" 2>&1 | tail -1)
  if print -r -- "$out" | grep -Eq "$want"; then printf "PASS  %-46s %s\n" "$LABEL" "$out"; else printf "FAIL  %-46s got: %s   wanted: %s\n" "$LABEL" "$out" "$want"; fails=$((fails+1)); fi; }

echo "--- certificate checks (client trusts ONLY the file given, or only the system store)"
LABEL="self-signed, system roots only"            check selfsigned 'RESULT error tls TlsErrorKind.BadCert' system
LABEL="CA-signed, but system roots only"           check good       'RESULT error tls TlsErrorKind.UnknownCa' system
LABEL="CONTROL: good cert, CA trusted"             check good       'RESULT ok status=' pem ca.pem
LABEL="wrong host name, CA trusted"                check wrongname  'RESULT error tls TlsErrorKind.HostnameMismatch' pem ca.pem
LABEL="expired, CA trusted"                        check expired    'RESULT error tls TlsErrorKind.Expired' pem ca.pem
LABEL="signed by a CA not in the store"            check unknownca  'RESULT error tls TlsErrorKind.UnknownCa' pem ca.pem
LABEL="self-signed, other CA trusted"              check selfsigned 'RESULT error tls TlsErrorKind.BadCert' pem ca.pem
# (a bare self-signed LEAF cannot be made a trust anchor: Blood requires anchors to be CA certificates,
#  so the positive control for 'trust decides' is the pair: good cert is UnknownCa with system roots and OK with ca.pem)
echo "--- details: what error each rejection gave"
for c in "wrongname ca.pem" "expired ca.pem" "unknownca ca.pem"; do set -- ${=c}; "$GATE" "https://localhost:${PORT[$1]}/" pem $2 2>&1 | tail -1 | sed "s/^/  $1: /"; done

echo "--- real hosts, NO key sent: a 401 means a VERIFIED TLS session was made"
for h in api.stripe.com/v1/payment_intents api.razorpay.com/v1/orders; do
  out=$("$GATE" "https://$h" system 2>&1 | tail -1); echo "  $h -> $out"
  print -r -- "$out" | grep -Eq 'status=(401|400|403)' || { echo "FAIL real host $h"; fails=$((fails+1)); }
done
echo
[ $fails -eq 0 ] && echo "GATE PASSED" || echo "GATE FAILED: $fails check(s)"
exit $fails
