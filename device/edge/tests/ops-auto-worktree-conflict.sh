#!/bin/sh
# Test of ops-auto bringing its branch onto main when main moved on and conflicts (issue 657): a conflict only in
# issues/ is resolved by the script (branch's version kept, (sistema) comment with main's changes as data, a step
# added on main to an issue the branch closes goes into a new issue, never a (HITL) step); a conflict in the code
# gets one more worker round, then a system block (issue with labels monitor,gateway), never a (HITL) step.
# From the repo root: device/edge/tests/ops-auto-worktree-conflict.sh
set -eu
R=$(pwd)
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
H=$t/home
mkdir -p "$H/bin" "$H/.local/bin" "$H/home-server/issues/open" "$H/home-server/issues/done"
cp "$R/device/edge/debian/ai-run" "$R/device/edge/debian/ops-auto" "$H/bin/"
printf '#!/bin/sh\n' > "$H/bin/ops-auto-card"
printf '#!/bin/sh\ncase $1 in HS_AUTO_QUOTA_MAX) echo 50 ;; HS_AUTO_PAUSE) echo 0 ;; HS_AUTO_MAX_PER_RUN) echo 1 ;; *) echo default ;; esac\n' > "$H/.local/bin/hs-setting"
printf '#!/bin/sh\nexit 0\n' > "$H/.local/bin/hs-runlog"
printf '#!/bin/sh\nexit 0\n' > "$H/.local/bin/issues-context"
# claude stub. Normal round: mode close = close issue 201 in the worktree while the owner (main) adds a step to it;
# code = commit a change of src.txt in the worktree while main commits another one on the same line.
# Resolve round (prompt starts "Porta il ramo"): merges main when $HOME/fix exists.
cat > "$H/.local/bin/claude" <<'EOS'
#!/bin/sh
case $2 in
"Porta il ramo"*) echo resolve >> "$HOME/rounds"; [ ! -e "$HOME/fix" ] || git merge -q -X ours main >/dev/null 2>&1 || true ;;
*)
	m=$(cat "$HOME/mode")
	case $m in
	close)
		mkdir -p issues/done; git mv issues/open/201-y.md issues/done/201-y.md
		printf 'Closed: 2026-11-20\n' >> issues/done/201-y.md
		git add -A; git commit -qm "201: closed"
		printf -- '- [ ] new step from the owner\n' >> "$HOME/home-server/issues/open/201-y.md" ;;
	code)
		echo branch > src.txt; git add -A; git commit -qm "202: work"
		echo main > "$HOME/home-server/src.txt"; git -C "$HOME/home-server" commit -qam "owner change" ;;
	esac ;;
esac
echo '{"type":"result","subtype":"success","is_error":false,"num_turns":3,"total_cost_usd":0.1}'
EOS
chmod +x "$H/bin/"* "$H/.local/bin/"*
cd "$H/home-server"
git init -q -b main && git config user.name t && git config user.email t@t
printf '# Y\n\nOpened: 2026-10-15\nBlocked on: -\nStatus: todo\n\nbody\n\n## Esecuzione\n- [ ] first\n' > issues/open/201-y.md
printf '# K\n\nOpened: 2026-10-15\nBlocked on: -\nStatus: backlog\n' > issues/open/299-keep.md
echo base > src.txt
git add -A && git commit -qm init
export HS_QUEUE_PROJECTS_JSON= HOME="$H" HS_AUTO_QUIET=-2000000000 HS_AUTO_REQUEST="$t/none.json" HS_AUTO_DETAIL="$t/detail.json" HS_ISSUES_JS="$R/device/edge/tracker/issues.js" HS_NOTIFY=/bin/true
ST=$H/.local/state/ops-auto
run() { "$H/bin/ops-auto" > "$t/out" 2>&1 || true; [ -z "${DBG:-}" ] || { tail -4 "$ST/ops-auto.log"; cat issues/done/201-y.md; git log --oneline --stat -4; }; }
fail=0
check() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: got '$2', want '$3'"; fail=1; }; }

# 1. conflict only in issues/: the script resolves it
echo close > "$H/mode"; run
check "issues conflict: branch on main" "$(git merge-base --is-ancestor ops-auto/201 main && echo yes || echo no)" yes
check "issues conflict: issue closed on main" "$([ -e issues/done/201-y.md ] && [ ! -e issues/open/201-y.md ] && echo yes || echo no)" yes
check "issues conflict: (sistema) comment" "$(grep -c '(sistema)' issues/done/201-y.md)" 1
check "issues conflict: main's line as data" "$(grep -c 'new step from the owner' issues/done/201-y.md)" 1
new=$(ls issues/open/ | grep -v '^201-\|^299-' | head -1 || true)
check "issues conflict: new issue for the step" "$([ -n "$new" ] && grep -c 'new step from the owner' "issues/open/$new" || echo 0)" 1
check "issues conflict: new issue is free" "$(grep -c '^Blocked on: -' "issues/open/${new:-none}" 2>/dev/null || echo 0)" 1
check "issues conflict: no HITL" "$(cat issues/done/201-y.md "issues/open/${new:-none}" 2>/dev/null | grep -c '(HITL)' || true)" 0
check "issues conflict: no worker round" "$([ -e "$H/rounds" ] && echo yes || echo no)" no
check "issues conflict: tree clean" "$(git status --porcelain | wc -l | tr -d ' ')" 0

# 2. conflict in the code: one worker round, then a system block
mkdir -p issues/open; printf '# Z\n\nOpened: 2026-10-15\nBlocked on: -\nStatus: todo\n\nbody\n' > issues/open/202-z.md
git rm -q --cached -r issues/open/201-y.md >/dev/null 2>&1 || true
git add -A; git commit -qm "issues: 202"
[ -z "$new" ] || { git mv "issues/open/$new" "issues/done/$new"; git commit -qm "issues: close helper"; }
echo code > "$H/mode"; run
check "code conflict: one resolve round" "$(grep -c resolve "$H/rounds")" 1
check "code conflict: branch not on main" "$(git merge-base --is-ancestor ops-auto/202 main && echo yes || echo no)" no
check "code conflict: system issue" "$(grep -l '^Labels: .*monitor' issues/open/*.md | wc -l | tr -d ' ')" 1
check "code conflict: blocked on an issue" "$(grep -c '^Blocked on: issue ' issues/open/202-z.md)" 1
check "code conflict: no HITL" "$(grep -c '(HITL)' issues/open/202-z.md || true)" 0
check "code conflict: owner's change kept" "$(cat src.txt)" main
[ -z "${DBG:-}" ] || { cat issues/open/202-z.md; ls issues/open; }
exit $fail
