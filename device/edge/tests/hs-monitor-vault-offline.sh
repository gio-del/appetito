#!/bin/sh
# Test of hs-monitor's check on vault devices not connecting to Syncthing (issue 148) with fake
# API answers. Run from the repo root: device/edge/tests/hs-monitor-vault-offline.sh
set -eu
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
P=PIXEL00-AAA; M=EDGEEDG-CCC
H=3600000 NOW=2000000000000
api() { # $1 = pixel connected, $2 = pixel lastSeen (ISO)
	cat <<J
{ "system/status": {"myID": "$M"},
  "config/folders/vault": {"devices": [{"deviceID": "$P"}, {"deviceID": "$M"}]},
  "config/devices": [{"deviceID": "$P", "name": "pixel"}, {"deviceID": "$M", "name": "localhost"}],
  "system/connections": {"connections": {"$P": {"connected": $1}}},
  "stats/device": {"$P": {"lastSeen": "$2"}, "$M": {"lastSeen": "1970-01-01T01:00:00+01:00"}} }
J
}
iso() { node -e "console.log(new Date($1).toISOString())"; }
never=1970-01-01T01:00:00+01:00
# connected; seen 10 h ago (under 24 h); seen 30 h ago; back online; never seen (first run, +23 h, +25 h).
jq -n --argjson ok "$(api true "$(iso $NOW)")" --argjson s10 "$(api false "$(iso $((NOW - 10*H)))")" \
	--argjson s30 "$(api false "$(iso $((NOW - 30*H)))")" --argjson nv "$(api false "$never")" \
	"{hours: 24, runs: [{now: $NOW, api: \$ok}, {now: $NOW, api: \$s10}, {now: $NOW, api: \$s30}, {now: $NOW, api: \$ok},
	  {now: $NOW, api: \$nv}, {now: $((NOW + 23*H)), api: \$nv}, {now: $((NOW + 25*H)), api: \$nv}, {now: $((NOW + 26*H)), api: \$ok}]}" > "$t/fake.json"
device/edge/debian/hs-monitor --vault-offline-test "$t/fake.json" > "$t/out"
cat > "$t/want" <<'W'
[]
[]
[{"fp":"vault-offline-pixel00","title":"Il dispositivo «pixel» non si collega a Syncthing"}]
[]
[]
[]
[{"fp":"vault-offline-pixel00","title":"Il dispositivo «pixel» non si collega a Syncthing"}]
[]
W
if diff -u "$t/want" "$t/out"; then echo "ok: hs-monitor vault offline"; else echo "FAIL: hs-monitor vault offline"; exit 1; fi

# History (issue 798): 35 episodes of 2 h (30 kept), one under 1 h (dropped), then an open one of 30 h
# whose issue text lists the last episodes.
runs=""
i=0
while [ $i -lt 35 ]; do
	b=$((NOW + i*100*H))
	runs="$runs {\"now\": $b, \"api\": \$off}, {\"now\": $((b + 2*H)), \"api\": \$ok},"
	i=$((i+1))
done
b=$((NOW + 40*100*H))
runs="$runs {\"now\": $b, \"api\": \$off}, {\"now\": $((b + H/2)), \"api\": \$ok},"
b=$((NOW + 41*100*H))
jq -n --argjson ok "$(api true "$(iso $NOW)")" --argjson off "$(api false never)" \
	"{hours: 24, history: true, text: true, runs: [$runs {now: $b, api: \$off}, {now: $((b + 30*H)), api: \$off}]}" > "$t/fake2.json"
# "never seen" counts from the first run that notices, so each episode starts at its own first run.
device/edge/debian/hs-monitor --vault-offline-test "$t/fake2.json" > "$t/out2"
hist=$(sed -n '/^{/p' "$t/out2")
n=$(echo "$hist" | jq '.["PIXEL00-AAA"].episodes | length')
first=$(echo "$hist" | jq '.["PIXEL00-AAA"].episodes[0].start')
dur=$(echo "$hist" | jq '.["PIXEL00-AAA"].episodes[-1].ms')
open=$(echo "$hist" | jq '.["PIXEL00-AAA"].open')
[ "$n" = 30 ] || { echo "FAIL: history keeps $n episodes, want 30"; exit 1; }
[ "$first" = "$((NOW + 5*100*H))" ] || { echo "FAIL: oldest kept episode starts $first"; exit 1; }
[ "$dur" = "$((2*H))" ] || { echo "FAIL: duration $dur"; exit 1; }
[ "$open" = "$b" ] || { echo "FAIL: open episode $open, want $b"; exit 1; }
grep -q '^\*\*Ultimi episodi\*\*' "$t/out2" || { echo "FAIL: issue text has no 'Ultimi episodi'"; exit 1; }
grep -q 'in corso da 30 h' "$t/out2" || { echo "FAIL: open episode missing in text"; exit 1; }
grep -q 'Tipico (30 episodi)' "$t/out2" || { echo "FAIL: typical line missing"; exit 1; }
if grep -q 'PIXEL00\|EDGEEDG' "$t/out2" && grep -v '^{' "$t/out2" | grep -q 'EDGEEDG'; then echo "FAIL: ids in text"; exit 1; fi
echo "ok: hs-monitor vault offline history"
