#!/bin/sh
# Test of debian/net-watch (issue 751) with a simulated network and a fake android-sh:
# nothing happens while the network is up; after N minutes down it toggles the Wi-Fi once, not again
# before another N minutes; on recovery it records the offline window; a LAN address different
# from HS_LAN_IP is flagged. No real `cmd wifi` call. From the repo root: device/edge/tests/net-watch.sh
set -eu
W=$PWD/device/edge/debian/net-watch
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT; mkdir "$t/c"
fail() { echo "FAIL: net-watch: $*"; cat "$t/s/net-watch.log" 2>/dev/null; exit 1; }
run() { # NOW PROBE_EXIT
	env NW_STATE=$t/s NW_CARD=$t/c/net.json NW_NOW=$1 NW_MIN=5 NW_SLEEP=0 NW_LAN_IP=198.51.100.8 HS_LAN_IP=198.51.100.111 \
		NW_PROBE="exit $2" NW_ANDROID="echo \"\$1\" >> $t/calls" sh "$W"; }
b=1800000000
run $b 0; [ ! -e "$t/calls" ] || fail "touched Wi-Fi while up"
[ "$(jq -r .state "$t/s/net-watch.json")" = up ] || fail "state up"
[ "$(jq -r .lan_ip_mismatch "$t/s/net-watch.json")" = true ] || fail "mismatch not flagged"
run $((b+120)) 1; run $((b+240)) 1; [ ! -e "$t/calls" ] || fail "acted before N minutes"
[ "$(jq -r .state "$t/s/net-watch.json")" = down ] || fail "state down"
run $((b+120+300)) 1
[ "$(wc -l < "$t/calls")" = 3 ] || fail "expected 3 android calls (off, on, scan)"
grep -q 'set-wifi-enabled disabled' "$t/calls" || fail "no disable"
run $((b+120+360)) 1; [ "$(wc -l < "$t/calls")" = 3 ] || fail "second attempt within N minutes"
run $((b+120+700)) 1; [ "$(wc -l < "$t/calls")" = 6 ] || fail "no retry after N minutes"
run $((b+1000)) 0
[ "$(jq -r .from "$t/s/net-offline.jsonl")" = $((b+120)) ] || fail "offline window from"
[ "$(jq -r .to "$t/s/net-offline.jsonl")" = $((b+1000)) ] || fail "offline window to"
[ ! -e "$t/s/net-watch.down" ] || fail "down marker left"
[ "$(jq -r .state "$t/c/net.json")" = Online ] || fail "card state"
jq -r .lan "$t/c/net.json" | grep -q '198.51.100.8 (diverso da' || fail "card lan"
sh "$W" --help | grep -q Network || fail "--help"
sh "$W" --bogus 2>/dev/null && fail "unknown option accepted"
echo "OK: net-watch"
