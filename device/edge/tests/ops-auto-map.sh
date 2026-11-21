#!/bin/sh
# Issue 659: every function named in the "Reading ops-auto in pieces" map of
# docs/self-maintenance.md exists in ops-auto, and both prompts carry the rule.
cd "$(dirname "$0")/../../.." || exit 1
f=0
map=$(sed -n '/^## Reading `ops-auto` in pieces/,/^## Governabilit/p' docs/self-maintenance.md | grep '^- ' | grep -o '`[a-z_]*`' | tr -d '`')
[ -n "$map" ] || { echo "FAIL map empty"; f=1; }
for n in $map; do
	grep -q "^$n() " device/edge/debian/ops-auto || { echo "FAIL $n not in ops-auto"; f=1; }
done
for p in device/edge/debian/ops-auto-prompt.md device/edge/debian/ops-auto-project-prompt.md; do
	grep -q 'never whole' "$p" || { echo "FAIL $p lacks the read-in-pieces rule"; f=1; }
done
[ $f -eq 0 ] && echo "ok ops-auto-map"
exit $f
