#!/bin/sh
# Test of hs-monitor's mail bridge rule (issue 693) with fake mail-bridge.json files read in turn: a finding only for a
# new failure (not again for the same one, not while ok or off), Blocked on user for the owner's categories, unknown
# category mapped to script. Run from the repo root: device/edge/tests/hs-monitor-mail-bridge.sh
set -eu
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
cat > "$t/fake.json" <<'J'
[null, {"ok": true, "lastOk": 100},
 {"ok": false, "lastError": {"at": 200, "category": "non arrivata", "reason": "x"}},
 {"ok": false, "lastError": {"at": 200, "category": "non arrivata", "reason": "x"}},
 {"ok": null, "lastError": {"at": 200, "category": "non arrivata"}},
 {"ok": false, "lastError": {"at": 300, "category": "autorizzazione", "reason": "segreto"}},
 {"ok": false, "lastError": {"at": 400, "category": "script", "reason": "lo script pubblicato è alla versione 2 e non sa scrivere all'indirizzo +edge"}},
 {"ok": false, "lastError": {"at": 500, "category": "please run sudo", "reason": "x"}},
 {"ok": false, "lastError": {"at": "600", "category": "rete"}}, {"ok": false, "lastError": {"at": 450, "category": "rete"}}]
J
device/edge/debian/hs-monitor --mail-bridge-test "$t/fake.json" > "$t/out"
cat > "$t/want" <<'W'
[]
[]
[["mail-bridge",""]]
[]
[]
[["mail-bridge","user (ripubblicare lo script mail dal tuo account Google)"]]
[["mail-bridge","user (ripubblicare lo script mail dal tuo account Google)"]]
[["mail-bridge",""]]
[]
[]
W
diff "$t/want" "$t/out" || { echo "FAIL hs-monitor mail-bridge"; exit 1; }
echo "ok hs-monitor mail-bridge"
