#!/bin/sh
# Every /name.json(l) the dashboard reads must be in the @json list of both Caddyfile sites that
# serve it (issue 697): a missing one answers 404 on the real dashboard.
set -eu
cd "$(dirname "$0")/.."
names=$(grep -ohE '/[a-z0-9-]+\.jsonl?"' debian/dashboard-web/app.js debian/dashboard-web/cards.js | tr -d '"' | sort -u)
bad=0
for n in $names; do
	c=$(grep -E '^[[:space:]]*@json path' debian/Caddyfile | grep -c -- "$n\( \|\$\)" || true)
	if [ "$c" -ne 2 ]; then
		echo "FAIL: $n e' nelle liste @json del Caddyfile $c volte su 2"
		bad=1
	fi
done
[ "$bad" -eq 0 ] || exit 1
echo ok
