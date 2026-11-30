#!/bin/sh
# Test of the --help rule (issue 725): -h/--help prints the usage on stdout, exits 0 and touches nothing;
# an unknown option (starts with -) exits 2 with the usage on stderr and touches nothing.
# Every command that writes something and is run by hand is listed here; a new one goes in the list.
# From the repo root: device/edge/tests/cli-help.sh
set -u
R=$(pwd)
D="$R/device/edge/debian"
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
fail=0
e=$(mktemp); trap 'rm -rf "$t" "$e"' EXIT
mkdir -p "$t/repo/issues/open" "$t/repo/issues/done" "$t/home" "$t/bin"
# the issues-* wrappers run the installed tracker: use the repo's copy, so the test sees the change
for w in issues-new issues-similar issues-next-id; do
	sed "s|/opt/hs-tracker/issues.js|$R/device/edge/tracker/issues.js|" "$D/$w" > "$t/bin/$w"
done
echo "x" > "$t/repo/issues/open/001-a.md"
snap() { (cd "$t" && find . -type f -o -type d | sort | xargs -r stat -c '%n %s %Y' 2> /dev/null | cksum); }
before=$(snap)
bin() { case $1 in issues-new|issues-similar|issues-next-id) echo "$t/bin/$1" ;; *) echo "$D/$1" ;; esac; }
for c in issues-new issues-similar issues-next-id issues-lint issues-context hs-notify hs-setting log-trim hs-run brain-propose brain-cal projects-publish project-worktree hs-secrets ai-run; do
	for h in --help -h; do
		[ "$c" = ai-run ] && [ "$h" = -h ] && continue
		out=$(cd "$t" && HOME="$t/home" ISSUES_REPO="$t/repo" sh "$(bin "$c")" "$h" 2> "$e"); rc=$?
		if [ "$rc" -eq 0 ] && [ -n "$out" ] && [ ! -s "$e" ]; then echo "ok   $c $h"; else echo "FAIL $c $h: rc=$rc"; fail=1; fi
	done
	[ "$c" = ai-run ] && continue
	out=$(cd "$t" && HOME="$t/home" ISSUES_REPO="$t/repo" sh "$(bin "$c")" --opzione-inventata 2> "$e"); rc=$?
	if [ "$rc" -eq 2 ] && [ -z "$out" ] && [ -s "$e" ]; then echo "ok   $c unknown option"; else echo "FAIL $c unknown option: rc=$rc"; fail=1; fi
done
[ "$(snap)" = "$before" ] && echo "ok   nothing touched" || { echo "FAIL files changed"; fail=1; }
# issues-new: a dash word is never taken as the title, even after the title
out=$(cd "$t" && ISSUES_REPO="$t/repo" sh "$t/bin/issues-new" "Titolo" --inventata 2>&1); rc=$?
{ [ "$rc" -eq 2 ] && [ "$(snap)" = "$before" ]; } && echo "ok   issues-new late unknown option" || { echo "FAIL issues-new late unknown option: rc=$rc $out"; fail=1; }
# a new command of the repo must have --help, or be in the closed exempt list (cron jobs, services)
for f in "$D"/*; do
	[ -f "$f" ] && head -1 "$f" | grep -q '^#!' || continue
	n=$(basename "$f")
	grep -q 'hs_help\|--help' "$f" && continue
	grep -qx "$n" "$R/device/edge/tests/cli-help-exempt.txt" || { echo "FAIL $n has no --help (add hs_help, see docs/ops-session.md)"; fail=1; }
done
exit "$fail"
