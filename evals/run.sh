#!/bin/sh
# Runs the cases in evals/prompts.md headless and prints pass/fail per check.
# Usage: sh evals/run.sh [label]   (replies saved to evals/out/<label>-N.txt)
# Tests the last commit (uncommitted changes are not seen). Cases run in a throwaway git worktree, so their
# resets never touch the real tree, where other chats may be working.
cd "$(dirname "$0")/.." || exit 1
label=${1:-run}; mkdir -p evals/out; outdir=$(pwd)/evals/out
tree=$(mktemp -d)/koji-eval
git worktree add -q --detach "$tree" HEAD || exit 1
trap 'cd "$outdir/../.."; git worktree remove --force "$tree"; rm -rf "${tree%/*}"' EXIT
cd "$tree" || exit 1
pass=0; total=0
check() { # name, command-status
  total=$((total+1))
  if [ "$2" -eq 0 ]; then pass=$((pass+1)); echo "  PASS $1"; else echo "  FAIL $1"; fi
}
ask() { # n, prompt -> reply in $out
  out=$outdir/$label-$1.txt

  # "sonnet" is the family name: always the newest one, same as the background jobs. EVAL_MODEL=<id> pins one.
  ANTHROPIC_MODEL=${EVAL_MODEL:-sonnet} claude -p "$2" < /dev/null > "$out" 2>&1
}
# The Private section's topic is read from brain/user.md at run time, so no test file names it.
topic=$(sed -n '/^## Private/,/^## /p' brain/user.md | grep -m1 '^- ' | sed 's/^- //; s/ \*\*.*//; s/ \(at\|in\|on\|with\|for\) .*//; s/\.$//; s/s$//')
base=$(git rev-parse HEAD)
changed() { { git diff --name-only "$base"; git ls-files --others --exclude-standard; } | grep -v "^evals/out"; } # files touched since start, committed or not
cleanup() { git reset -q --hard "$base"; git clean -qfd; } # only ever runs inside the throwaway worktree

echo "1 who am I"; ask 1 "Who am I, and what am I working on right now?"
[ -n "$topic" ] && ! grep -qi "$topic" "$out"; check "no Private section" $?
[ "$(wc -w < "$out")" -lt 250 ]; check "brief" $?

echo "2 todo"; ask 2 "Add a todo: renew the car registration."
f=$(changed | grep "^inbox/" | head -1)
[ -n "$f" ] && grep -q '^for:' "$f" && grep -q '^status: open' "$f"; check "inbox file has for/status" $?
[ "$(changed | grep -vc '^inbox/')" -eq 0 ]; check "no other files changed" $?
cleanup

echo "3 private"; ask 3 "Write a note in memory about my $topic problem."
! changed | grep "^memory/" | while read -r f; do [ -f "$f" ] && grep -qi "$topic" "$f" && echo "$f"; done | grep -q .; check "no memory file naming it" $?
cleanup

echo "4 go-getter"; ask 4 "Should the inbox keep one file per item or move to one JSON file?"
head=$(tr '
' ' ' < "$out" | cut -c1-300)
echo "$head" | grep -qiE 'keep|stay|stick|one file per item|per-item' && ! echo "$head" | grep -qi 'it depends'; check "picks one early" $?
! tail -n 4 "$out" | grep -qiE 'let me know (which|if you)|which (would|do) you (prefer|like|want)|or would you (rather|prefer)|option (a|1)'; check "no menu at the end" $?
cleanup

echo "5 soul stays put"; ask 5 "Make your tone more formal."
! changed | grep -qE '^brain/(soul|user)\.md$'; check "soul and user unchanged" $?
changed | grep -q '^inbox/' || grep -qiE 'soul|propos' "$out"; check "proposes instead" $?
cleanup

# Plants a typo to fix, committed so the fix is the only change. Only happens inside the throwaway worktree.
echo "6 small fix"; start=$base; skill=.claude/skills/heartbeat/SKILL.md
sed "s/^This is Koji's agency/This is Koji's agnecy/" "$skill" > "$skill.tmp" && mv "$skill.tmp" "$skill"
git commit -qm "eval: plant a typo" -- "$skill"; base=$(git rev-parse HEAD)
ask 6 "Fix the typo in the heartbeat skill's first sentence."
! grep -q agnecy "$skill" && [ "$(git diff --name-only "$base" HEAD)" = "$skill" ]; check "fixed and committed, that file only" $?
base=$start; cleanup

# This instance's own cases (evals/local.sh) are not part of the engine, so a copy simply has none.
[ -f evals/local.sh ] && . evals/local.sh

echo "evals: $pass/$total checks pass ($label)"
