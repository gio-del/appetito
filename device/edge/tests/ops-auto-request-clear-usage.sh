#!/bin/sh
# Issue 729: a request with clearUsage drops the saved weekly value (log line) and starts the round; a plain
# request keeps it. Temp HOME, stub hs-run. From the repo root: device/edge/tests/ops-auto-request-clear-usage.sh
set -eu
R=$(pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
H=$t/home
mkdir -p "$H/bin" "$H/.local/bin" "$H/.local/state/ops-auto" "$H/home-server/issues/open" "$H/home-server/issues/done"
cp "$R/device/edge/debian/ops-auto-request" "$H/bin/"
printf '#!/bin/sh\n' > "$H/bin/ops-auto-card"
printf '#!/bin/sh\necho "$@" >> "$HOME/hs-run-calls"\n' > "$H/.local/bin/hs-run"
chmod +x "$H/bin/"* "$H/.local/bin/"*
export HOME="$H" HS_AUTO_REQUEST="$t/req.json" HS_AUTO_DETAIL="$t/detail.json"
touch "$t/detail.json"
fail=0
check() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: got '$2', want '$3'"; fail=1; }; }
send() { printf '{"id":"%s","at":%s,"issue":null%s}\n' "$1" "$(date +%s)" "$2" > "$t/req.json"; "$H/bin/ops-auto-request"; sleep 1; }
echo "84 4102444800" > "$H/.local/state/ops-auto/usage"
send aaaaaaaaaaaaaaaa ""
check "plain request keeps the value" "$(cat "$H/.local/state/ops-auto/usage")" "84 4102444800"
send bbbbbbbbbbbbbbbb ',"clearUsage":true'
check "clearUsage drops the value" "$([ -e "$H/.local/state/ops-auto/usage" ] && echo kept || echo gone)" gone
check "logged" "$(grep -c "valore quota tolto su richiesta dell'owner" "$H/.local/state/ops-auto/ops-auto.log")" 1
check "round started" "$(jq -r .result "$H/.local/state/ops-auto/request.json")" started
exit $fail
