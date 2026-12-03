#!/bin/sh
# Test of hs-monitor and the known offline windows of net-watch (issue 751): a job that failed for lack
# of network inside a window is dropped, any other failure (or one outside the window) is kept, and the
# window becomes one event of its own. From the repo root: device/edge/tests/hs-monitor-net-offline.sh
set -eu
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
M=$PWD/device/edge/debian/hs-monitor
b=1800000000
printf '{"from":%s,"to":%s}\n' "$b" $((b+3600)) > "$t/net-offline.jsonl"
q() { HS_NET_STATE=$t node "$M" --net-offline-test "$1" "$2"; }
fail() { echo "FAIL: hs-monitor net-offline: $*"; exit 1; }
[ "$(q $((b+1000)) 'curl: (6) Could not resolve host: x' | head -1)" = dropped ] || fail "network error in window kept"
[ "$(q $((b+1000)) 'tests failed: 3' | head -1)" = kept ] || fail "other failure dropped"
[ "$(q $((b+9000)) 'Could not resolve host' | head -1)" = kept ] || fail "network error outside window dropped"
q $((b+1000)) x | grep -q '^Server offline dalle .* alle ' || fail "no window event"
# an open window (net-watch.down) also drops, and gives no event yet
rm "$t/net-offline.jsonl"; echo "$b" > "$t/net-watch.down"
[ "$(q $((b+500)) 'Temporary failure in name resolution' | head -1)" = dropped ] || fail "open window"
[ "$(q $((b+500)) x | wc -l)" = 1 ] || fail "event for an open window"
echo "OK: hs-monitor net-offline"
