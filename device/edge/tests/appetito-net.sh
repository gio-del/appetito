#!/bin/sh
# Test of the "network absent" handling of appetito-publish --ci-check and appetito-auto (issue 797).
# A stub curl fails like a dead DNS (exit 6, "Could not resolve host") or like a real error (404): the first
# must skip with exit 0 and say "rete assente", the second must still exit 1 with its message; more than
# 24 hours of absence is a fault again.
# From the repo root: device/edge/tests/appetito-net.sh
set -eu
root=$(pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
fail() { echo "FAIL: $*"; exit 1; }
mkdir "$t/bin"
cat > "$t/bin/curl" << 'E'
#!/bin/sh
case $(cat "$STUB/mode") in
dns) echo "curl: (6) Could not resolve host: api.github.com" >&2; exit 6 ;;
*) echo "curl: (22) The requested URL returned error: 404" >&2; exit 22 ;;
esac
E
cat > "$t/bin/git" << 'E'
#!/bin/sh
case "$*$(cat "$STUB/mode")" in
*fetch*dns) echo "fatal: unable to access 'https://github.com/x/': Could not resolve host: github.com" >&2; exit 128 ;;
esac
exec /usr/bin/git "$@"
E
chmod +x "$t/bin/curl" "$t/bin/git"
printf 'tok\n' > "$t/token"
printf 'HS_APPETITO_REPO=someone/appetito\n' > "$t/env"
printf '#!/bin/sh\n[ "$1" = HS_APPETITO_AUTO ] && echo 1\n' > "$t/set"; chmod +x "$t/set"
export STUB="$t" PATH="$t/bin:$PATH" HS_GIT_TOKEN="$t/token" HS_ENV_FILE="$t/env" HS_PROJECTS_FILE=/dev/null
export HS_NET_WAITS="0 0" HS_APPETITO_AUTO_STATE="$t/state" HS_SETTING_CMD="$t/set"
run() { sh "$root/scripts/appetito-publish" "$@"; }

# 1. DNS down: exit 0, the reason is said
echo dns > "$t/mode"
out=$(run --ci-check 2>&1) || fail "dns down must exit 0: $out"
echo "$out" | grep -q 'rete assente' || fail "dns message: $out"
[ -s "$t/state/net-since" ] || fail "absence not recorded"

# 2. real error with the network up: exit 1 and the old message
echo 404 > "$t/mode"
if out=$(run --ci-check 2>&1); then fail "real error must exit 1: $out"; fi
echo "$out" | grep -q 'run non leggibili' || fail "real error message: $out"

# 3. absent for more than 24 hours: a fault again
echo dns > "$t/mode"
echo $(($(date +%s) - 90000)) > "$t/state/net-since"
if out=$(run --ci-check 2>&1); then fail "24 hours must exit 1: $out"; fi
echo "$out" | grep -q 'piu. di 24 ore' || fail "24 hours message: $out"
rm -f "$t/state/net-since"

# 4. appetito-auto: fetch fails for DNS: skip, exit 0, state not advanced
mkdir -p "$t/hs/scripts"
cp "$root/scripts/appetito-auto" "$t/hs/scripts/"
/usr/bin/git init -q -b main "$t/hs"
/usr/bin/git -C "$t/hs" -c user.name=T -c user.email=t@localhost commit -q --allow-empty -m one
/usr/bin/git init -q -b main "$t/pub"
out=$(sh "$t/hs/scripts/appetito-auto" "$t/pub" 2>&1) || fail "auto dns must exit 0: $out"
echo "$out" | grep -q 'rete assente' || fail "auto message: $out"
[ ! -e "$t/state/last" ] || fail "auto advanced its state"
echo "ok: appetito-net"
