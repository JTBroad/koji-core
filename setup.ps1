# One-time setup after cloning or unzipping (Windows). Safe to run again.
# `node app/up.mjs` does this itself; run it by hand only if you use a harness without the app.
# Skills live in .claude/skills (Claude Code). Codex and pi look in .agents/skills,
# so this makes .agents/skills a link to the same folder. No admin needed.
# A copy that came as a zip has no git history yet: this starts one, since memory and undo live in git.

$link   = Join-Path $PSScriptRoot ".agents\skills"
$target = Join-Path $PSScriptRoot ".claude\skills"

if (Test-Path $link) { Write-Host "OK: .agents\skills already exists" }
else {
  New-Item -ItemType Directory -Force (Split-Path $link) | Out-Null
  New-Item -ItemType Junction -Path $link -Target $target | Out-Null
  Write-Host "Linked .agents\skills -> .claude\skills"
}

if (-not (Test-Path (Join-Path $PSScriptRoot ".git"))) {
  Push-Location $PSScriptRoot
  git init -q; git add -A 2>$null; git commit -q -m "first commit: Koji from a shared zip"
  if ($LASTEXITCODE -eq 0) { Write-Host "Started a git repo with one commit" }
  else {
    Write-Host 'git could not commit. Set your name first: git config --global user.name "Your Name"; git config --global user.email you@example.com. Then run this again.'
    Remove-Item -Recurse -Force .git
    Pop-Location; exit 1
  }
  Pop-Location
}
