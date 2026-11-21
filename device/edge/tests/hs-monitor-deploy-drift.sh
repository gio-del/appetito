#!/bin/sh
# Test of the "installed differs from main" check of hs-monitor (issue 657): a deploy from a worktree branch that
# has not reached main after 30 minutes gives one finding per branch; a deploy from main, a young one, one whose
# commit is on main or whose branch has nothing left over gives none. From the repo root: device/edge/tests/hs-monitor-deploy-drift.sh
set -eu
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
now=1800000000000
s() { printf '{"branch":"%s","commit":"abc1234","when":%s}' "$1" "$2"; }
old=$(( now / 1000 - 3600 )); young=$(( now / 1000 - 600 ))
cat > "$t/in.json" <<J
{"now": $now, "cases": [
 {"stamp": $(s ops-auto/657 "$old"), "mainBranch": "main", "onMain": false, "ahead": 2},
 {"stamp": $(s ops-auto/657 "$young"), "mainBranch": "main", "onMain": false, "ahead": 2},
 {"stamp": $(s main "$old"), "mainBranch": "main", "onMain": false, "ahead": 2},
 {"stamp": $(s ops-auto/657 "$old"), "mainBranch": "main", "onMain": true, "ahead": 2},
 {"stamp": $(s ops-auto/657 "$old"), "mainBranch": "main", "onMain": false, "ahead": 0},
 {"stamp": $(s 'bad branch;' "$old"), "mainBranch": "main", "onMain": false, "ahead": 2},
 {"stamp": null, "mainBranch": "main", "onMain": false, "ahead": 2}
]}
J
node device/edge/debian/hs-monitor --deploy-drift-test "$t/in.json" > "$t/out"
printf '%s\n' '["deploy-drift-ops-auto-657"]' '[]' '[]' '[]' '[]' '[]' '[]' > "$t/want"
diff "$t/want" "$t/out" || { echo "FAIL: deploy drift"; exit 1; }
echo "ok   deploy drift"
