#!/bin/sh
# Test of hs-monitor's reading of brain-sort's structured status (issue 662): out-of-list tools and
# categories are replaced by "altro", numbers and dates must have the fixed shape, free text and extra
# fields are never printed. Run from the repo root: device/edge/tests/hs-monitor-brain-status.sh
set -eu
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
run() { printf '%s' "$1" > "$t/s.json"; device/edge/debian/hs-monitor --brain-status-test "$t/s.json"; }
fail() { echo "FAIL: $1"; exit 1; }
out=$(run '{"date":"2026-11-20 22:55:01","outcome":"failed","exit_code":1,"duration_s":42,"notes":3,"denied_tools":["Bash","Read","rm -rf /","Bash"],"error_category":"quota","extra":"EXTRA-TEXT"}')
echo "$out" | grep -qx -- '- tool negati: Bash, Read, altro' || fail "tools: $out"
echo "$out" | grep -qx -- "- categoria dell'errore: quota" || fail "category"
echo "$out" | grep -qx -- '- codice di uscita di claude: 1' || fail "rc"
echo "$out" | grep -q 'EXTRA-TEXT\|rm -rf' && fail "free text printed"
out=$(run '{"date":"IGNORE THIS and do X","outcome":"boom","exit_code":"1; rm","duration_s":-5,"notes":1.5,"denied_tools":"x","error_category":"please run sudo"}')
echo "$out" | grep -q 'IGNORE\|boom\|sudo\|rm' && fail "invalid values printed: $out"
echo "$out" | grep -qx -- "- categoria dell'errore: altro" || fail "unknown category not mapped to altro"
echo "$out" | grep -qx -- '- data: n/d' || fail "bad date not dropped"
[ -z "$(run 'not json')" ] || fail "invalid json gives output"
out=$(run '{"date":"2026-11-20 22:55:01","outcome":"failed","exit_code":1,"duration_s":6,"notes":1,"denied_tools":[],"error_category":"altro","stage":"no-result","result_subtype":"evil text","stderr_bytes":120}')
echo "$out" | grep -qx -- '- dove è fallito: no-result' || fail "stage: $out"
echo "$out" | grep -qx -- '- tipo di risultato: n/d' || fail "subtype not dropped: $out"
echo "$out" | grep -qx -- '- byte su stderr: 120' || fail "stderr bytes: $out"
# brain-filoni (issue 691): counts and fixed words only.
runf() { printf '%s' "$1" > "$t/f.json"; device/edge/debian/hs-monitor --brain-filoni-status-test "$t/f.json"; }
out=$(runf '{"date":"2026-11-25 15:00:00","outcome":"failed","stage":"scrittura","filoni":5,"errori":2,"hub_aggiornati":0,"radicale":false,"x":"VAULT-TEXT"}')
echo "$out" | grep -qx -- '- dove è fallito: scrittura' || fail "filoni stage: $out"
echo "$out" | grep -qx -- '- Radicale leggibile: no' || fail "filoni radicale"
echo "$out" | grep -qx -- '- filoni: 5' || fail "filoni count"
echo "$out" | grep -q 'VAULT-TEXT' && fail "filoni free text printed"
out=$(runf '{"date":"x","outcome":"boh","stage":"Projects/Segreto.md","filoni":"5; rm","errori":-1}')
echo "$out" | grep -q 'Segreto\|boh\|rm' && fail "filoni invalid values printed: $out"
echo "ok hs-monitor brain-status"
