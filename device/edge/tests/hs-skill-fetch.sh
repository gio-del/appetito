#!/bin/sh
# Test of hs-skill-fetch (issue 499; Impeccable and frontend-design: owner, 2026-11-25) on fake local archives
# and a stray engine, no network: right pins install only the skill folder, read-only; a wrong sha256 (archive
# or file tree), an archive without the skill or with a symlink install nothing and keep the previous copy;
# one skill failing does not stop the others (exit 1); a second run is a no-op. Impeccable is text only
# (owner, 2026-11-25): no engine downloaded or installed, an old scripts/bin removed, and the installed
# launcher always fails with exit 127 and the owner's message, never downloading.
# From the repo root: device/edge/tests/hs-skill-fetch.sh
set -eu
F=$PWD/device/edge/debian/hs-skill-fetch
t=$(readlink -f "$(mktemp -d)"); trap 'rm -rf "$t"' EXIT
fail() { echo "FAIL: hs-skill-fetch: $*"; cat "$t/log" 2> /dev/null; exit 1; }
Z=0000000000000000000000000000000000000000000000000000000000000000
sum() { sha256sum "$1" | cut -d' ' -f1; }
treesum() { (cd "$1" && find . -type f -print | LC_ALL=C sort | xargs -r -d '\n' sha256sum) | sha256sum | cut -d' ' -f1; }
mk() { # mk NAME [extra]: archive NAME.tar.gz with one top folder, like a GitHub archive
	r=$t/src-$1/repo-abc; mkdir -p "$r/.claude/skills/ui-ux-pro-max/scripts/tests" "$r/.claude/skills/ui-ux-pro-max/data" "$r/.claude/skills/other" "$r/cli"
	echo "# skill" > "$r/.claude/skills/ui-ux-pro-max/SKILL.md"; echo "print(1)" > "$r/.claude/skills/ui-ux-pro-max/scripts/search.py"
	echo "t" > "$r/.claude/skills/ui-ux-pro-max/scripts/tests/t.py"; echo "a,b" > "$r/.claude/skills/ui-ux-pro-max/data/x.csv"
	echo "no" > "$r/.claude/skills/other/SKILL.md"; echo "no" > "$r/cli/run.sh"
	case ${2:-} in link) ln -s /etc/passwd "$r/.claude/skills/ui-ux-pro-max/data/l" ;; empty) rm "$r/.claude/skills/ui-ux-pro-max/SKILL.md" ;; esac
	tar -czf "$t/$1.tar.gz" -C "$t/src-$1" repo-abc
}
run() { HS_SKILL_ONLY=ui-ux-pro-max HS_SKILL_NOUSER=1 HS_SKILLS_DIR=$t/out HS_SKILL_URL=file://$t/$1.tar.gz HS_SKILL_SHA256=$2 sh "$F" > "$t/log" 2>&1; }
D=$t/out/ui-ux-pro-max
mk good; sha=$(sum "$t/good.tar.gz")
run good $Z && fail "installed with a wrong sha256"
[ ! -e "$D" ] || fail "something installed after a wrong sha256"
run good "$sha" || fail "exit with the right sha256"
[ -f "$D/SKILL.md" ] && [ -f "$D/scripts/search.py" ] && [ -f "$D/data/x.csv" ] || fail "skill files missing"
[ ! -e "$D/scripts/tests" ] || fail "scripts/tests installed"
[ ! -e "$t/out/other" ] && [ -z "$(find "$t/out" -name run.sh)" ] || fail "files outside the skill installed"
[ -z "$(find "$D" -perm /022)" ] || fail "writable by group or others"
run good "$sha" || fail "second run"; [ ! -s "$t/log" ] || fail "second run is not a no-op"
mk link link; run link "$(sum "$t/link.tar.gz")" && fail "installed an archive with a symlink"
mk empty empty; run empty "$(sum "$t/empty.tar.gz")" && fail "installed an archive without SKILL.md"
[ -f "$D/SKILL.md" ] && [ ! -e "$D/data/l" ] || fail "previous copy not kept"

# Impeccable, text only (owner, 2026-11-25): a fake repo (with a stray scripts/bin), a curl on PATH that records any call.
mki() { # mki NAME [link]: fake pbakaus/impeccable archive
	r=$t/src-$1/impeccable-abc; s=$r/.claude/skills/impeccable
	mkdir -p "$s/reference" "$s/scripts/data" "$s/scripts/bin/linux-arm64" "$r/crates" "$r/.cursor/skills/impeccable"
	echo "# impeccable" > "$s/SKILL.md"; echo "floor" > "$s/reference/craft-floor.md"; echo "{}" > "$s/scripts/data/font-index.json"
	printf '#!/bin/sh\ncurl -o x https://example.invalid/engine\n' > "$s/scripts/impeccable"; echo "@echo off" > "$s/scripts/impeccable.cmd"
	echo "bin" > "$s/scripts/bin/linux-arm64/impeccable"
	echo 0.1.30 > "$s/scripts/VERSION"; echo "rust" > "$r/crates/x.rs"; echo "no" > "$r/.cursor/skills/impeccable/SKILL.md"
	[ "${2:-}" != link ] || ln -s /etc/passwd "$s/reference/l"
	tar -czf "$t/$1.tar.gz" -C "$t/src-$1" impeccable-abc
	cp -R "$s" "$t/tree-$1"; rm "$t/tree-$1/scripts/impeccable.cmd"
}
mkdir -p "$t/bin"; printf '#!/bin/sh\necho "$*" >> %s/curl.log\nexec /usr/bin/curl "$@"\n' "$t" > "$t/bin/curl"; chmod +x "$t/bin/curl"
runi() { # runi ARCHIVE TREE
	PATH=$t/bin:$PATH HS_SKILL_ONLY=impeccable HS_SKILL_NOUSER=1 HS_SKILLS_DIR=$t/out HS_SKILL_URL_IMPECCABLE=file://$t/$1.tar.gz \
		HS_SKILL_TREE_IMPECCABLE=$2 HS_ENGINE_URL=file://$t/engine sh "$F" > "$t/log" 2>&1
}
I=$t/out/impeccable
mki imp; it=$(treesum "$t/tree-imp")
runi imp $Z && fail "impeccable: installed with a wrong file-tree sha256"
grep -q "sha256 of the skill files mismatch" "$t/log" || fail "impeccable: no message on a wrong file-tree sha256"
[ ! -e "$I" ] || fail "impeccable: something installed after a mismatch"
mki ilink link; runi ilink "$(treesum "$t/tree-ilink")" && fail "impeccable: installed an archive with a symlink"
[ ! -e "$I" ] || fail "impeccable: something installed from an archive with a symlink"
# An older install with the engine: the next run replaces it and its scripts/bin goes.
mkdir -p "$I/scripts/bin/linux-arm64"; echo "old" > "$I/scripts/bin/linux-arm64/impeccable"; echo "old pin" > "$I/.pin"
rm -f "$t/curl.log"
runi imp "$it" || fail "impeccable: exit with the right pin"
[ -f "$I/SKILL.md" ] && [ -f "$I/reference/craft-floor.md" ] && [ -f "$I/scripts/data/font-index.json" ] || fail "impeccable: skill files missing"
[ ! -e "$I/scripts/bin" ] || fail "impeccable: scripts/bin (engine) installed or left from the old install"
[ "$(grep -c . "$t/curl.log")" = 1 ] || fail "impeccable: more than the skill archive downloaded"
! grep -q engine "$t/curl.log" || fail "impeccable: the engine was downloaded"
[ ! -e "$I/scripts/impeccable.cmd" ] && [ -z "$(find "$t/out" -name x.rs)" ] && [ ! -e "$t/out/.cursor" ] || fail "impeccable: files outside the skill installed"
[ -x "$I/scripts/impeccable" ] || fail "impeccable: launcher not executable"
[ -z "$(find "$I" -perm /022)" ] && [ -z "$(find "$I" -type f -perm /111 ! -path '*/scripts/impeccable')" ] || fail "impeccable: wrong modes"
! grep -q example.invalid "$I/scripts/impeccable" || fail "impeccable: upstream launcher kept"
rm -f "$t/curl.log"
for v in context update ""; do
	rc=0; PATH=$t/bin:$PATH "$I/scripts/impeccable" $v > "$t/log" 2>&1 || rc=$?
	[ "$rc" = 127 ] || fail "impeccable: launcher \"$v\" exit $rc, not 127"
	grep -qF "motore di Impeccable non installato sul server per scelta dell'owner (2026-11-25): segui la sezione \"Launcher unavailable\" di SKILL.md" "$t/log" || fail "impeccable: launcher message"
done
[ ! -e "$t/curl.log" ] || fail "impeccable: the launcher downloaded something"
runi imp "$it" || fail "impeccable: second run"; [ ! -s "$t/log" ] || fail "impeccable: second run is not a no-op"

# frontend-design: a fake anthropics/skills archive pinned by its file tree.
mkf() {
	r=$t/src-$1/skills-abc; mkdir -p "$r/skills/frontend-design" "$r/skills/pdf"
	echo "# frontend-design" > "$r/skills/frontend-design/SKILL.md"; echo "Apache" > "$r/skills/frontend-design/LICENSE.txt"; echo "no" > "$r/skills/pdf/SKILL.md"
	tar -czf "$t/$1.tar.gz" -C "$t/src-$1" skills-abc
}
runf() { HS_SKILL_ONLY=frontend-design HS_SKILL_NOUSER=1 HS_SKILLS_DIR=$t/out HS_SKILL_URL_FRONTEND=file://$t/$1.tar.gz HS_SKILL_TREE_FRONTEND=$2 sh "$F" > "$t/log" 2>&1; }
FD=$t/out/frontend-design
mkf fde; ft=$(treesum "$t/src-fde/skills-abc/skills/frontend-design")
runf fde $Z && fail "frontend-design: installed with a wrong sha256"
[ ! -e "$FD" ] || fail "frontend-design: something installed after a wrong sha256"
runf fde "$ft" || fail "frontend-design: exit with the right sha256"
[ -f "$FD/SKILL.md" ] && [ -f "$FD/LICENSE.txt" ] && [ ! -e "$t/out/pdf" ] || fail "frontend-design: wrong files"
[ -z "$(find "$FD" -perm /022)" ] || fail "frontend-design: writable by group or others"
runf fde "$ft" || fail "frontend-design: second run"; [ ! -s "$t/log" ] || fail "frontend-design: second run is not a no-op"

# All three: one failing keeps the others going and the run fails.
rm -rf "$t/out"
PATH=$t/bin:$PATH HS_SKILL_NOUSER=1 HS_SKILLS_DIR=$t/out HS_SKILL_URL=file://$t/good.tar.gz HS_SKILL_SHA256=$sha \
	HS_SKILL_URL_IMPECCABLE=file://$t/imp.tar.gz HS_SKILL_TREE_IMPECCABLE=$Z \
	HS_SKILL_URL_FRONTEND=file://$t/fde.tar.gz HS_SKILL_TREE_FRONTEND=$ft sh "$F" > "$t/log" 2>&1 && fail "all: exit 0 with one skill failing"
[ -f "$D/SKILL.md" ] && [ -f "$FD/SKILL.md" ] && [ ! -e "$I" ] || fail "all: one failing skill stopped the others or got installed"
echo "ok: hs-skill-fetch"
