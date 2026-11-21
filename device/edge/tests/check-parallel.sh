#!/bin/sh
# Test of device/edge/check running the tests in parallel (issue 631): a folder of fake tests, one failing,
# with 4 jobs and with 1 (in sequence): same report, same exit code, the duration on the last line.
# Run from the repo root: device/edge/tests/check-parallel.sh
set -eu
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
mkdir "$t/tests"
printf 'echo ok: a\n' > "$t/tests/a.sh"
printf 'echo "ok: riga"\necho "FAIL: motivo del guasto"\nexit 1\n' > "$t/tests/b.sh"
printf 'sleep 1\necho ok: c\n' > "$t/tests/c.sh"
printf 'echo "fail: secondo guasto"\nexit 1\n' > "$t/tests/d.sh"
fail() { echo "FAIL: check-parallel: $1"; exit 1; }
for jobs in 4 1; do
	rc=0
	HS_CHECK_TESTS="$t/tests" HS_CHECK_JOBS=$jobs sh device/edge/check --tests > "$t/out$jobs" 2>&1 || rc=$?
	[ "$rc" = 1 ] || fail "exit code $rc with $jobs jobs"
	grep -q "^FAIL test $t/tests/b.sh" "$t/out$jobs" || fail "b.sh not reported ($jobs jobs)"
	grep -q "^    FAIL: motivo del guasto" "$t/out$jobs" || fail "fail line of b.sh missing ($jobs jobs)"
	grep -q "^    ok: riga" "$t/out$jobs" && fail "non-fail line shown ($jobs jobs)"
	grep -q "^FAIL test $t/tests/d.sh" "$t/out$jobs" || fail "d.sh not reported ($jobs jobs)"
	[ "$(grep -n '^FAIL test' "$t/out$jobs" | cut -d: -f1 | head -1)" -lt "$(grep -n "^FAIL test $t/tests/d.sh" "$t/out$jobs" | cut -d: -f1)" ] || fail "order ($jobs jobs)"
	grep -Eq '^check failed: 2 \([0-9]+s\)$' "$t/out$jobs" || fail "last line ($jobs jobs): $(tail -1 "$t/out$jobs")"
done
# Green folder: exit 0 and duration.
rm "$t/tests/b.sh" "$t/tests/d.sh"
HS_CHECK_TESTS="$t/tests" sh device/edge/check --tests > "$t/green" 2>&1 || fail "green folder exits non-zero"
grep -Eq '^check ok \(solo test, [0-9]+s\)$' "$t/green" || fail "green last line: $(tail -1 "$t/green")"
echo "ok: check-parallel"
