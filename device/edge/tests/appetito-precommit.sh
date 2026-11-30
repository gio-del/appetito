#!/bin/sh
# Test of scripts/appetito-precommit (issue 702): the copy of Appetito is tried before the commit.
# Historic cases: #681 (a fake key or HS_LEETCODE_USER in a listed file: refused, file and line named) and
# #682 (deploy `cp` of a script that the public copy does not have: refused). A commit that touches no listed
# file is not tried at all. Temp repo only. From the repo root: device/edge/tests/appetito-precommit.sh
set -eu
[ -x "${HS_GITLEAKS:-/usr/local/lib/hs/gitleaks}" ] || { echo "skip: appetito-precommit (gitleaks not installed)"; exit 0; }
src=$(pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
fail() { echo "FAIL: appetito-precommit: $*"; exit 1; }
r=$t/r; mkdir -p "$r/scripts" "$r/device/edge/debian" "$r/appetito" "$r/other"
for s in appetito-precommit appetito-build appetito-check; do cp "$src/scripts/$s" "$r/scripts/"; done
for s in hs-secrets hs-attribution; do cp "$src/device/edge/debian/$s" "$r/device/edge/debian/"; done
cp "$src/device/edge/home-server.env.example" "$r/device/edge/"
printf 'device/edge/deploy\ndevice/edge/debian/present\ndevice/edge/debian/hs-secrets\ndevice/edge/debian/hs-attribution\ndevice/edge/lib.sh\n' > "$r/appetito/files"
printf '#!/bin/sh\ncp "$D/present" "$STAGE/"\n' > "$r/device/edge/deploy"
printf '#!/bin/sh\necho hi\n' > "$r/device/edge/debian/present"
printf 'echo plain\n' > "$r/device/edge/lib.sh"; echo x > "$r/other/free.txt"
cd "$r"; git init -q -b main; git config user.email t@t; git config user.name t
git add -A; git commit -qm base
pc() { git add -A; sh scripts/appetito-precommit "$@" 2>&1; }
out=$(pc device/edge/deploy) || fail "clean copy refused: $out"
# a commit outside the list costs nothing and is not tried (even with a fake key in it)
echo 'k=ghp_abcdefghijklmnopqrstuvwxyz0123456789' > other/free.txt # FAKE test datum
out=$(pc other/free.txt) || fail "unlisted file was tried: $out"
git checkout -q other/free.txt; git reset -q
# #681: a key-like value in a listed file
echo 'TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789' >> device/edge/lib.sh # FAKE test datum
out=$(pc device/edge/lib.sh) && fail "fake key accepted"
case $out in *device/edge/lib.sh*) ;; *) fail "file not named: $out" ;; esac
git checkout -q HEAD -- device/edge/lib.sh; git reset -q; git checkout -q device/edge/lib.sh
# the value of the personal env file in a listed file
echo "ssh /home/""me/x" >> device/edge/lib.sh
out=$(pc device/edge/lib.sh) && fail "home path accepted"
git reset -q; git checkout -q device/edge/lib.sh
# #682: a cp of a script the copy does not have
printf '#!/bin/sh\ncp "$D/present" "$D/ai-token-set" "$STAGE/"\n' > device/edge/deploy
out=$(pc device/edge/deploy) && fail "cp of an absent script accepted"
case $out in *ai-token-set*) ;; *) fail "absent script not named: $out" ;; esac
# the same with cpo (the deliberate exception) passes
printf '#!/bin/sh\ncp "$D/present" "$STAGE/"\ncpo "$D/ai-token-set" "$STAGE/"\n' > device/edge/deploy
out=$(pc device/edge/deploy) || fail "cpo refused: $out"
echo "ok: appetito-precommit"
