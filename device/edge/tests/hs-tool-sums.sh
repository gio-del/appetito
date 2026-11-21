#!/bin/sh
# Test of hs-tool-sums (issue 664) on fake manifests: valid entries give the right sha256; bad versions, file
# names and sha256 values are discarded; a broken manifest keeps the previous file.
# From the repo root: device/edge/tests/hs-tool-sums.sh
set -eu
F=$PWD/device/edge/debian/hs-tool-sums
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
fail() { echo "FAIL: hs-tool-sums: $*"; cat "$t/log" 2> /dev/null; exit 1; }
A=$(printf 'a%.0s' $(seq 64)); B=$(printf 'b%.0s' $(seq 64))
cat > "$t/go.json" <<EOF
[{"version":"go1.27.4","files":[
 {"filename":"go1.27.4.linux-amd64.tar.gz","os":"linux","arch":"amd64","kind":"archive","sha256":"$A"},
 {"filename":"go1.27.4.linux-arm64.tar.gz","os":"linux","arch":"arm64","kind":"archive","sha256":"NOTHEX"},
 {"filename":"go1.27.4.src.tar.gz","os":"","arch":"","kind":"source","sha256":"$A"},
 {"filename":"../evil.tar.gz","os":"linux","arch":"amd64","kind":"archive","sha256":"$A"}]},
 {"version":"go1.x; rm","files":[{"filename":"go1.1.linux-amd64.tar.gz","os":"linux","arch":"amd64","kind":"archive","sha256":"$A"}]}]
EOF
mkdir -p "$t/node/v22.1.0"
echo '[{"version":"v22.1.0"},{"version":"bad"}]' > "$t/node/index.json"
printf '%s  node-v22.1.0-linux-x64.tar.xz\n%s  node-v22.1.0-win-x64.zip\nshort  node-v22.1.0-linux-arm64.tar.xz\n' "$B" "$B" > "$t/node/v22.1.0/SHASUMS256.txt"
run() { HS_TOOLSUMS_OUT=$t/out/sums.tsv HS_TOOLSUMS_GO_URL=file://$t/go.json HS_TOOLSUMS_NODE_BASE=file://$t/node sh "$F" > "$t/log" 2>&1; }
run || fail "exit"
want=$(printf 'go\t1.27.4\tgo1.27.4.linux-amd64.tar.gz\t%s\nnode\t22.1.0\tnode-v22.1.0-linux-x64.tar.xz\t%s' "$A" "$B")
[ "$(cat "$t/out/sums.tsv")" = "$want" ] || { cat "$t/out/sums.tsv"; fail "content differs"; }
echo 'not json' > "$t/go.json"
run && fail "broken manifest accepted"
[ "$(cat "$t/out/sums.tsv")" = "$want" ] || fail "previous file not kept"
echo "ok: hs-tool-sums"
