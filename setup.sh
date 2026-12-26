#!/bin/sh
# One-time setup after cloning or unzipping (macOS / Linux). Safe to run again.
# `node app/up.mjs` does this itself; run it by hand only if you use a harness without the app.
# Skills live in .claude/skills (Claude Code). Codex and pi look in .agents/skills,
# so this makes .agents/skills a link to the same folder.
# A copy that came as a zip has no git history yet: this starts one, since memory and undo live in git.
cd "$(dirname "$0")"
if [ -e .agents/skills ]; then echo "OK: .agents/skills already exists"
else
  mkdir -p .agents
  ln -s ../.claude/skills .agents/skills
  echo "Linked .agents/skills -> .claude/skills"
fi
if [ ! -e .git ]; then
  git init -q && git add -A 2>/dev/null && git commit -q -m "first commit: Koji from a shared zip" \
    && echo "Started a git repo with one commit" \
    || { echo "git could not commit. Set your name first: git config --global user.name \"Your Name\"; git config --global user.email you@example.com. Then run this again."; rm -rf .git; exit 1; }
fi
