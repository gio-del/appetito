#!/bin/sh
# Test of attriti-card (issue 468): weekly measure of the requests to the owner, history, trend. Offline.
# From the repo root: device/edge/tests/attriti-card.sh
set -eu
R=$(cd "$(dirname "$0")/../../.." && pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
fail=0
check() { [ "$2" = "$3" ] || { echo "FAIL: $1: got '$2', want '$3'" >&2; fail=1; }; }
cat > "$t/sig" <<'EOF2'
#!/bin/sh
cat "$FAKE_DIR/sig.json"
EOF2
chmod +x "$t/sig"
run() { HOME=$t HS_ATTRITI_SIGNALS="$t/sig" HS_ATTRITI_CARD="$t/card.json" HS_ATTRITI_HISTORY="$t/hist.json" HS_ATTRITI_NOW=$1 FAKE_DIR=$t node "$R/device/edge/debian/attriti-card"; }
echo '{"counts":{"hitlUnanswered":5,"blockedUser":4},"hitl":[{"answered":false,"waitedDays":9},{"answered":true,"waitedDays":30}],"blockedUser":[{"days":12}],"failedRuns":[{},{}]}' > "$t/sig.json"
run 2026-11-02
check "hitl" "$(jq .hitlWaiting "$t/card.json")" 5
check "max wait" "$(jq .maxWaitDays "$t/card.json")" 12
check "rounds" "$(jq .roundsToOwner "$t/card.json")" 2
check "week monday" "$(jq -r .week "$t/card.json")" 2026-11-02
check "no trend first week" "$(jq -r .trend "$t/card.json")" ""
echo '{"counts":{"hitlUnanswered":2,"blockedUser":3},"hitl":[],"blockedUser":[],"failedRuns":[]}' > "$t/sig.json"
run 2026-11-04; check "same week replaced" "$(jq 'keys | length' "$t/hist.json")" 1
echo '{"counts":{"hitlUnanswered":1,"blockedUser":3},"hitl":[],"blockedUser":[],"failedRuns":[]}' > "$t/sig.json"
run 2026-11-10
check "week 2" "$(jq -r .week "$t/card.json")" 2026-11-09
check "trend down" "$(jq -r .trend "$t/card.json")" "in calo"
check "previous" "$(jq .previous.hitlWaiting "$t/card.json")" 2
echo '{"counts":{"hitlUnanswered":2,"blockedUser":1}}' > "$t/sig.json"; run 2026-11-10
check "mail line" "$(jq -r .mail "$t/card.json" | grep -c '^Attriti: 2 domande senza risposta')" 1
echo '{"counts":{},"hitl":[{"issue":1,"step":"a","answered":false,"waitedDays":5,"open":true},{"issue":2,"step":"b","answered":false,"waitedDays":50,"open":true},{"issue":3,"step":"risposto","answered":true,"waitedDays":90,"open":true},{"issue":4,"step":"chiusa","answered":false,"waitedDays":80,"open":false},{"issue":5,"step":"c","answered":false,"waitedDays":20,"open":true},{"issue":6,"step":"d","answered":false,"waitedDays":10,"open":true}]}' > "$t/sig.json"; run 2026-11-10
check "top count" "$(jq '.top | length' "$t/card.json")" 3
check "top order" "$(jq -r '[.top[].issue] | join(",")' "$t/card.json")" "2,5,6"
check "top fields" "$(jq -r '.top[0] | "\(.step) \(.waitedDays)"' "$t/card.json")" "b 50"
LONG=$(printf 'x%.0s' $(seq 1 150))
echo '{"counts":{},"hitl":[{"issue":12345,"step":"'"$LONG"'","answered":false,"waitedDays":123,"open":true}]}' > "$t/sig.json"; run 2026-11-10
# the Monday mail line is "Da sbloccare: #N <step> (D giorni)": must stay under 100 characters
check "line under 100" "$(jq -r '.top[0] | "Da sbloccare: #\(.issue) \(.step) (\(.waitedDays) giorni)" | length < 100' "$t/card.json")" true
[ "$fail" = 0 ] && echo "attriti-card: ok"
exit "$fail"
