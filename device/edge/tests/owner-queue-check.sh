#!/bin/sh
# Test of owner-queue-check (issue 667): system blocks go back to the system, real owner steps stay. Offline.
# From the repo root: device/edge/tests/owner-queue-check.sh
set -eu
R=$(cd "$(dirname "$0")/../../.." && pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
fail=0
check() { [ "$2" = "$3" ] || { echo "FAIL: $1: got '$2', want '$3'" >&2; fail=1; }; }
mkdir -p "$t/issues/open"
cat > "$t/new" <<'EOF2'
#!/bin/sh
f=$ISSUES_REPO/issues/open/900-sys.md
printf '# %s\n\nRelated: %s\n' "$1" "$(echo "$*" | sed 's/.*--related \([^ ]*\).*/\1/')" > "$f"
echo "$f"
EOF2
chmod +x "$t/new"
mk() { printf '# T%s\n\nOpened: 2026-11-01\nBlocked on: user (%s)\nStatus: todo\n%s\n\n## Esecuzione\n%s\n' "$1" "$2" "$3" "$4" > "$t/issues/open/$1-x.md"; }
mk 101 "scegli il layout" "Owner-kind: scelta" "- [ ] (HITL) Quale layout? (gusto)"
mk 102 "serve il log della CI" "Owner-kind: scelta" "- [ ] (HITL) Incolla il log (why)"
mk 103 "3 tentativi falliti" "" "- [ ] (HITL) Come proseguire (why)"
mk 104 "scegli" "Owner-kind: boh" "- [ ] (HITL) Quale? (why)"
mk 105 "attesa" "Owner-kind: fisico" ""
mk 106 "scegli" "" "- [ ] (HITL) Quale? (why)"
mk 107 "avviso senza versione corretta" "Owner-kind: scelta" "- [ ] (HITL) Accetti il rischio? (nessun aggiornamento sicuro, serve la tua scelta)"
mk 108 "" "Owner-kind: scelta
Fingerprint: advisory-debian-cve-x-pkg" "- [ ] (HITL) Accetti il rischio senza versione corretta? (serve la tua scelta)"
mk 109 "" "Owner-kind: scelta" "- [ ] (HITL) Mergio solo le versioni patch? (scelta)"
run() { HOME=$t HS_ISSUES_MIRROR=$t/none.json HS_OQ_REPO=$t HS_OQ_CARD=$t/card.json HS_ISSUES_NEW=$t/new "$R/device/edge/debian/owner-queue-check" "$@"; }
run --dry-run > "$t/dry"
check "dry changes nothing" "$(grep -c '^Blocked on: user' "$t"/issues/open/10?-x.md | grep -c ':1')" 9
check "dry no card" "$([ -f "$t/card.json" ] && echo yes || echo no)" no
run > "$t/out"
check "valid stays" "$(grep -c '^Blocked on: user' "$t/issues/open/101-x.md")" 1
check "choice word in step stays" "$(grep -c '^Blocked on: user' "$t/issues/open/109-x.md")" 1
check "log goes back" "$(grep -c '^Blocked on: issue 900' "$t/issues/open/102-x.md")" 1
check "tentativi goes back" "$(grep -c '^Blocked on: issue 900' "$t/issues/open/103-x.md")" 1
check "bad kind goes back" "$(grep -c '^Blocked on: issue 900' "$t/issues/open/104-x.md")" 1
check "doubtful untouched" "$(grep -c '^Blocked on: user' "$t/issues/open/105-x.md")" 1
check "comment" "$(grep -c 'owner-queue-check' "$t/issues/open/102-x.md")" 1
check "missing kind goes back" "$(grep -c '^Blocked on: issue 900' "$t/issues/open/106-x.md")" 1
check "card reported" "$(jq .reported "$t/card.json")" 4
check "advisory without fix stays" "$(grep -c '^Blocked on: user' "$t/issues/open/107-x.md")" 1
check "advisory by fingerprint stays" "$(grep -c '^Blocked on: user' "$t/issues/open/108-x.md")" 1
check "card waiting" "$(jq .waiting "$t/card.json")" 5
check "card watch" "$(jq .watch "$t/card.json")" 1
# Project issues with needs-owner (mirror): log in title -> blocked + system issue; epic -> same; a real choice stays
mkdir -p "$t/w" "$t/st"
cat > "$t/mirror.json" <<'EOF2'
{"projects":{"proj":{"stale":false,"issues":[
{"number":7,"state":"open","title":"Incolla il log della CI","labels":["needs-owner"],"created":"2026-11-01T00:00:00Z"},
{"number":8,"state":"open","title":"Scegli il colore","labels":["needs-owner"],"created":"2026-11-01T00:00:00Z"},
{"number":9,"state":"open","title":"Grande lavoro","labels":["needs-owner","epic"],"created":"2026-11-01T00:00:00Z"},
{"number":10,"state":"closed","title":"Il log vecchio","labels":["needs-owner"],"created":"2026-11-01T00:00:00Z"}]},
"old":{"stale":true,"issues":[{"number":1,"state":"open","title":"log","labels":["needs-owner"]}]}}}
EOF2
rm -f "$t"/issues/open/*-x.md "$t/card.json"
prun() { HOME=$t HS_OQ_REPO=$t HS_OQ_CARD=$t/card.json HS_ISSUES_NEW=$t/new HS_ISSUES_MIRROR=$t/mirror.json HS_WRITES_DIR=$t/w HS_OQ_STATE=$t/st "$R/device/edge/debian/owner-queue-check" "$@"; }
prun --dry-run > /dev/null
check "project dry writes nothing" "$(ls "$t/w" | wc -l | tr -d ' ')" 0
prun > "$t/pout"
check "project log+epic reported" "$(jq .reported "$t/card.json")" 2
check "project choice stays" "$(jq .waiting "$t/card.json")" 1
check "project watch" "$(jq .watch "$t/card.json")" 1
check "project blocked label" "$(cat "$t"/w/*.req.json | jq -s '[.[]|select(.number==7 and .action=="label-add" and .label=="blocked")]|length')" 1
check "project needs-owner removed" "$(cat "$t"/w/*.req.json | jq -s '[.[]|select(.number==9 and .action=="label-remove" and .label=="needs-owner")]|length')" 1
check "project untouched #8" "$(cat "$t"/w/*.req.json | jq -s '[.[]|select(.number==8)]|length')" 0
check "sysblock record" "$(cat "$t/st/sysblock/proj-7.issue")" 900
[ "$fail" = 0 ] && echo "owner-queue-check: ok"
exit "$fail"
