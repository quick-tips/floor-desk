# FloorDesk

Desktop app (Electron + React + TypeScript) for organizing robot log dumps and analyzing them with
an AI agent (Claude Code, Antigravity `agy` or Codex) using the `robot-log-diagnosis` skill. It also
connects to VOS for error history, log downloads and support tickets, lets the agent read the robot
system's own history through the site's [FloorPicks](https://github.com/quick-tips/floor-picks) when
it has one (set on the Locations page), and pairs with the
[FloorPilot](https://github.com/quick-tips/floor-pilot) phone app.

## Setup

You need:

- Node.js 24+
- Python 3 on PATH (the skill's scripts use it)
- [`agent-harness`](https://github.com/dawnlit-ai/agent-harness) checked out next to this repo
  (`../agent-harness`)
- At least one agent CLI, installed and signed in: `claude`, `agy` or `codex login`

```powershell
npm install
npm run dev          # run with hot reload
npm run build:win    # Windows installer in dist/
```

To test with a separate profile (settings, skill, analyses):

```powershell
$env:RLA_USER_DATA = "C:\tmp\rla-test"; npm run dev
```

## Updates

Installed copies update themselves from this repo's GitHub releases.

**Release:** on GitHub, go to **Actions → Release → Run workflow** on `master` and pick patch,
minor or major. Or from a terminal: `gh workflow run release.yml -f bump=patch`.

**Nightly builds** are published automatically every night as prereleases. Installed copies get
them only with **Settings → Updates → Nightly builds** on.

**Update token:** releases need `MAIN_VITE_UPDATE_TOKEN`, a fine-grained GitHub token. Its
resource owner is `quick-tips`, it covers only `floor-desk`, and its only permission is
**Contents: Read-only**. Store it as a repository secret for Actions, or in `.env` to release
locally (`npm run release`). Renew it before it expires: copies built with an expired token stop
updating.

## The skill

The `robot-log-diagnosis` skill lives in `skills/robot-log-diagnosis/`. In `npm run dev`, the app's
Skill page edits these files directly, so commit the changes like any other code. Each analysis
runs on its own copy of the skill.

## Where data is kept

`%APPDATA%\robot-log-analyzer` (it keeps the app's old name): settings, the dump library, analyses,
issues and encrypted VOS passwords.

## Code map

```
skills/        the robot-log-diagnosis skill
src/main/      Electron main process: agents, library, VOS, MCP tools, phone link, updater
src/renderer/  React UI
src/shared/    types and the IPC contract
scripts/       release and i18n scripts
```
