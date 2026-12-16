# FloorDesk

FloorDesk (formerly Robot Log Analyzer) is a desktop app (Electron + React + TypeScript) for
organizing robot log dumps and analyzing them with an agent (Claude Code, the Antigravity CLI
`agy` or Codex) that uses the **`robot-log-diagnosis`** skill you can view and edit in the app. It is the
computer side of [FloorPilot](https://github.com/quick-tips/floor-pilot), the phone app.

- **Locations:** manage multiple warehouses/sites from the **Locations** page (or the switcher at
  the top of the left sidebar). Each location is one VOS server: the project code VOS keeps for
  it (its Project Settings) tells the sites apart, and the project's name is the location's, so
  no name is typed. Each location also has its own library folder, VOS connection (server, user,
  encrypted password or the one the VOS app saved, trusted certificate) and site notes for the
  agent. Switch locations to filter **Log dumps**, **Analyses** and **VOS errors**, or choose
  **All locations** to browse dumps and analyses across every site.
  New dumps join the active location and can be reassigned in their detail panel.
  When the VOS app on this computer signs in to a VOS server, its project code tells whether it is
  a site visited before (the app switches to its location, or offers to) or a new one (the app
  offers to add it as a location); see [VOS](#vos-vehicle-operation-suit).
- **Log dumps:** a library of dump folders (one folder per location). It accepts drag & drop or browse, copies dumps into the
  active location's library, and extracts `.tar.gz` / `.7z` / `.zip` archives. The list sorts by when the logs were
  collected or when they were added (click the column header; again for oldest first). With
  **Settings → Move imported archives to a backup folder** on, each archive is moved there once it
  is extracted (out of Downloads, or wherever it was added from; `name-2.tar.gz` when the name is
  taken), and the dump's panel shows it there. Without a folder set, it is `archive-backups\` in the
  app data directory.
- **Photos & videos:** each dump can carry photos and videos from the site (the robot, its screen
  or lights, the floor, an obstacle). Add them in the dump's panel (**Add…**, or drop them on the
  Log dumps page while the dump is open), or take them with FloorPilot on a paired phone (see
  [Phone link](#phone-link-floorpilot)). They are kept in the dump's own `_media` folder, so Export
  takes them along and deleting the dump from the library deletes them. The panel shows
  thumbnails (Explorer's / Quick Look's, so videos get a frame); click one to view it full size or
  play it (← → between them, Esc closes), open it in the system's viewer, or move it to the
  Recycle Bin. Files are dated when they were taken. An analysis of the dump lists them for the
  agent, which can look at the photos; it is also given their folder and told to look there again
  before it finishes its report, for any added while it works. A video whose codec the app can't play (HEVC without
  Windows' HEVC extension, say) opens in the system's player.
- **Export:** a dump's panel saves the dump folder as an archive (to Downloads by default, named
  after its `<ip>_<yymmddhhmmss>` folder) with the system's `tar` (bsdtar), in the format chosen
  in **Settings → Log library → Export format**:
  - **`.tar.gz`** (the default) is the format VOS downloads logs in, packed in seconds: a 270 MB
    dump took 3 s (71 MB), a 2.5 GB one 13 s (184 MB; the archive VOS had sent of it was 179 MB).
  - **`.7z`** is packed as small as bsdtar makes it: LZMA2 at level 9 (64 MB dictionary) in one
    solid block. It runs on one CPU core at about 5 MB/s, so it comes out a little smaller but
    takes minutes: the same 270 MB dump took 53 s (61 MB), and a 3 GB dump takes around 10 minutes.

  Either way most of a dump is the rotated `*_gz` logs and camera JPEGs, which are already
  compressed. Files go in unchanged (the `.gz` logs stay gzip, as the skill reads them), so adding
  the archive to a library again gives the same dump. The jobs list shows the export's progress and
  can cancel it, and the archive appears under its name only once it is complete. A name typed
  without the format's extension gets it (`x.gz` becomes `x.tar.gz`).
- **Time zone check:** each dump shows the UTC offset its robot logs in (from its log lines; the
  panel also shows `pts_info.timeZone` from `params-v9.json`, the setting on the robot), checked
  against its location's **site time zone** (an IANA name such as `America/New_York`, set in
  **Locations**) at the time the robot collected its logs, so daylight saving time is followed.
  Without one, a robot is compared with the offset most of the location's robots log in (the
  latest dump of each). The Log dumps list flags robots on another time and counts them, the
  Locations page lists the site's robots by offset, and an analysis of a flagged dump tells the
  agent how far the robot's log times are from the site's local time. Only robots with a dump in
  the library are checked there; **Tools → Robot time zones** checks every robot.
- **Tools → Robot time zones:** **Check all robots** asks every robot the location's VOS lists for
  its smallest log package (the basic info module `uptime`: about 130 KB and a few seconds each,
  four robots at a time; it is saved in a temporary folder and deleted once read). The robot always
  adds `params-v9.json`, so the table shows the time zone set on it (`pts_info.timeZone`) and the
  offset its clock shows (from the `<ip>_<yymmddhhmmss>` folder it names with its own clock, against
  the moment it was asked), compared with the site's time zone. Robots VOS lists offline are not
  asked; their latest dump in the library stands in, as for a robot that gives no answer. Sort by
  **Robot** (IP order) or by **Result**: robots off the site's time first (the biggest gap first),
  then a setting the clock doesn't show, no answer, offline, and the ones that match; click again
  to flip, and the sort is remembered. Stop
  leaves out the robots not asked yet; each row can be checked again; **Copy** puts the table on
  the clipboard for a spreadsheet. The last check is kept per location in `data\time-zones\`.
- **Robot types:** each dump is auto-detected from its `params-v9.json` (`robot_type_name`,
  `robot_type`, `robot_code`, …) using rules you define, and you can override the type per dump.
  Each robot type has its own model-specific notes for the agent.
- **Analyses:** pick a dump, describe the problem (or use a template), choose the agent (Claude Code,
  agy or Codex), and the agent investigates using the diagnosis skill (`robot-log-diagnosis`) and that robot type's notes. Tool calls, camera frames it opens, and its reasoning stream live;
  it writes a `report.md` in your chosen target language (default in Settings → Agent, overridable per analysis; Report tab also translates into other languages and exports to `.md`). Ask follow-ups in the same session.
  - **Stop / Continue:** **Stop** ends the agent's run (with its python/bash children). An analysis
    that stopped, was running when the app closed, or ended with an error has a **Continue** button
    that resumes the same session and tells the agent to carry on from where it was cut off rather
    than start over; the transcript marks the point with a _Continued_ divider. An analysis that
    ended before the agent started its session, or before it took a step on the last question (a
    refused request, say), asks that question again instead.
  - **Continue with…** picks what it goes on with, for that analysis only (Settings stay as they
    are): any agent, any model it lists (agy's by provider: Gemini, Claude, GPT, and the
    Orchestrator with its planner and executor), and the effort, with the agent's plan usage
    below and a limit the analysis stopped on marked beside the models it covers. Its own agent
    goes on in the same session. A session cannot move between agents, so another agent takes
    over in a new one: the app copies the skill snapshot the analysis ran with to where that agent
    loads skills, writes its system prompt, and writes `handoff.md` to the workspace, the
    conversation so far with each tool call and its result shortened, which the agent reads first.
    What the earlier agent kept only in its session (agy's plan, say) does not carry over.
    Follow-ups and Report translations then use the new agent. The transcript's divider says what
    it went on with (_Continued with …_, _Handed over to …_).
  - **Usage limits:** when the agent stops on a usage limit or quota, the conversation says so and
    when it resets. agy keeps a quota for its Claude and GPT models apart from Gemini's: when that
    one runs out, **Continue on Gemini** goes on at once with Gemini models in place of the Claude
    or GPT ones (the Orchestrator's planner or executor, or the model), for that analysis only;
    the header shows the roles it changed, and Settings stay as they are. **Continue with…** is
    there too, to go on with another model or with Claude Code.
  - **Prompt cache:** with Claude Code, each _Turn finished_ line shows the share of the turn's
    input read from the prompt cache (`cache hit 97%`). Hover it for the token counts and the
    turn's first request: a high share there means a follow-up or Continue found the conversation
    still cached (Claude Code's runs here write 1-hour entries, renewed by every request); a low
    one means it had expired and was sent in full again. agy and Codex do not report their cache.
  - **Titles:** the agent starts `report.md` with a `# ` heading naming the incident: fault code,
    robot-local time and cause in a few words, e.g.
    `MOC002301 at 14:32 - QR code 5023 unreadable, dirty label`. Unless you typed a title when
    starting the analysis, that heading becomes its title after each turn, so the list shows what
    each analysis found instead of "Root cause". Renaming an analysis keeps your title from then on.
    Analyses started before this keep their titles.
  - **Findings:** with the report, the agent records its conclusion in fields through the app's
    `record_findings` tool: fault codes, fault family (the skill's playbooks, plus network and
    other), confidence, root cause, time, position or QR code, and the checks to make on site. They
    show as chips under the title and as a card above the report, the Analyses search finds them,
    and later analyses read them (see [The app's tools](#the-apps-tools-mcp)).
  - **Links:** links in the conversation and the report open with a click: web pages in the
    browser, files and folders (`file:///` links, `C:\…` paths, and code spans such as
    `report.md`, `scripts/report.py` or `params-v9.json`) with their default app, or **Shift+click**
    to show one in its folder. A path without its folder is looked for in the analysis' workspace,
    then its skill snapshot, then anywhere in its dump; a code span becomes a link only once the
    file is found, and hovering a link shows its full path. The analysis' own `report.md` opens in
    the Report tab. Programs and scripts (`.py`, `.bat`, `.exe`, …) are shown in their folder, never run.
  - **Skill suggestions:** what the agent proposes to change in the diagnosis skill has its own
    tab next to Conversation and Report, and stays out of `report.md`. The tab shows the changes it
    filed or ran into (see Skill ideas below) as one Markdown document, with why, the change and how
    to check it, to **Copy** or **Save as…** `.md` and hand to an agent that decides on them.
    Differences between a robot and what the skill describes, which robot-type notes may ask for,
    go there too.
  - **Tickets:** **Submit ticket** sends a ticket about the analysis to the support team, the same
    as VOS's own **Ticket Submission**. The form is filled in from the findings (title, description,
    fault time); you choose the urgency and the files: the report, the dump's photos and videos, the
    robot's logs (packed as `.tar.gz`) and any others. **Rewrite with AI** puts the description in
    the language you pick and changes what you ask for; **Undo** takes it back. The ticket's number and where it stands show
    under the analysis' title, and VOS lists it with the site's other tickets. See
    [Tickets](#tickets).
- **VOS errors:** connect each location's VOS (Vehicle Operation Suit) server in **Locations** and each dump shows its
  robot's Error History around the collection time. Errors are fetched automatically for new dumps;
  select some to start an analysis about them. The errors close to the collection are also given to
  every analysis of that dump.
- **Quicktron Picks and WES reports** are no longer part of FloorDesk: they moved to FloorPicks, a
  web app of their own. See [Quicktron Picks and WES reports](#quicktron-picks-and-wes-reports).
- **Phone link:** pairs with [FloorPilot](https://github.com/quick-tips/floor-pilot) (the companion
  phone app) to run VOS's Standalone Tool 9.0 workflows on the phone through this app's VOS login:
  a robot's live status and errors, its own commands, online / offline, remote control, and
  **Download & analyze** started from the phone so the report is ready when you are back at the
  computer. See [Phone link (FloorPilot)](#phone-link-floorpilot).
- **Skill:** the app maintains the single `robot-log-diagnosis` skill, with all playbooks,
  references, scripts and sub-skills inside one folder. You can browse its files (`SKILL.md`,
  `scripts/`, `references/`), edit them with syntax highlighting and Markdown preview, import,
  export, or install to Claude Code (as a link to the app copy, see
  [One skill copy for the app, Claude Code and Antigravity](#one-skill-copy-for-the-app-claude-code-and-antigravity)).
  The **Scripts** view lists the skill's scripts with each script's purpose and usage (from its
  docstring), shows a script's `--help`, runs `selftest.py`, and marks scripts with uncommitted
  changes when the skill folder is a git repository.
- **Skill ideas:** agents file the changes they propose to the skill (a script that crashed, a
  check they had to do by hand, a new failure mode) with the app's `suggest_skill_update` tool. The
  Skill page's **Ideas** view lists them with the file, the change, how to check it and every
  analysis that ran into the problem (each analysis' **Skill suggestions** tab shows its own): an
  agent that meets a problem already filed adds itself to it instead of filing it again, so the
  problems that keep coming back stand out. **Copy** one as Markdown to hand to an agent that
  decides on it and makes the change, and **Delete** it once that is settled: agents see every
  suggestion still listed. They are kept in `data\skill-suggestions.json` and outlive the analyses
  that made them.
- **Skill version:** `SKILL.md` carries a version in its frontmatter (`metadata.version`). Every
  change saved on the Skill page (saving a file, or adding, renaming or deleting one) raises its
  last number, 1.0.3 → 1.0.4. Setting a higher version yourself in `SKILL.md`, e.g. 1.1.0 for a
  new playbook, keeps yours. Edits made outside the app (Claude Code, an editor, git) are not
  bumped automatically, so the app adds an 8-digit fingerprint of the skill's files that changes
  with any edit, e.g. `1.0.4 (3f2a9c1e)`. The Skill page shows it, each analysis records the
  version it ran with (shown under the analysis title), and the agent starts its **Suggested
  skill updates** section with `Skill version: …`, so you can tell which version a suggestion was
  made against.
- **Language:** the app is in English or Simplified Chinese (简体中文): **Settings → General →
  Interface language**, which by default follows the system (Simplified Chinese when it comes
  before English in the system's languages). It changes when you save, and covers the pages,
  dialogs and the messages the app shows. Reports have their own language (Settings → Agent), and
  what the agent is told (its instructions, the analysis questions) stays in English.

## Requirements

- Node.js 24+ (agent-harness requires it)
- At least one agent CLI, installed and signed in. Analyses run it headless with your existing login.
  - [Claude Code](https://code.claude.com): run `claude` in a terminal once.
  - Antigravity CLI (`agy`, tested with 1.5.15): run `agy` in a terminal once.
  - [Codex](https://developers.openai.com/codex) (tested with 0.177): run `codex login` in a
    terminal once. The app finds the standalone installer's copy
    (`%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`) or one on the PATH (npm's `codex.cmd`).

  Settings → Agent picks which one new analyses use; each analysis can still pick another.

- Python 3 on PATH (the Quicktron skill's scripts use it)

## Run

```powershell
npm install
npm run dev          # development, hot reload
npm run build:win    # Windows installer in dist/
npm run build:mac    # macOS dmg in dist/
npm run release      # Windows installer, published for installed copies to update to (see Updates)
npm run nightly      # a nightly build of master, published as a prerelease (see Updates → Nightly builds)
```

Use a separate profile (settings, skill, analyses) for testing:

```powershell
$env:RLA_USER_DATA = "C:\tmp\rla-test"; npm run dev
```

## Updates

The installed app updates itself from this repository's GitHub releases. It checks when it
starts and every 4 hours, downloads a newer version in the background, then offers **Restart now**
(saying which running analyses and jobs that would stop) or installs it when the app closes.
**Settings → Updates** shows the version, where the update stands, **Check now**, why a check
failed, and **Nightly builds**, which updates to nightlies too (below). The repository is private,
so the app reads the releases with a token built into it (`src/main/updater.ts`); development
builds do not update themselves.

**The update token**: a fine-grained token that can only read this repository, so anyone who has
the app can read the code with it, and nothing more. Make it once:

1. GitHub → Settings → Developer settings → Fine-grained tokens → **Generate new token**.
2. Resource owner: **quick-tips** (a token made for your own account cannot see this repository:
   GitHub answers 404). Repository access: **Only select repositories** → `floor-desk`.
   Permissions: **Contents: Read-only** (Metadata: Read-only comes with it). Expiration: the
   longest you are allowed.
3. Store it where releases are built: for GitHub Actions, as the repository secret
   `MAIN_VITE_UPDATE_TOKEN` (repository Settings → Secrets and variables → Actions); on your own
   computer, in `.env` at the repository root (git ignores `.env`, and it is not packaged):

   ```
   MAIN_VITE_UPDATE_TOKEN=github_pat_...
   ```

Each copy keeps the token it was built with: once it expires, those copies stop updating and need
the next version installed by hand. So before it expires, make a new token, store it as above and
publish a release: the copies that update to it get the new token.

**Publishing a release**:

- On GitHub: **Actions → Release → Run workflow** on `master`. Pick how far above the latest
  release the version goes (**patch** `1.0.1` → `1.0.2`, **minor** → `1.1.0`, **major** → `2.0.0`)
  and, if you like, write release notes. It sets `version`, commits that to `master` as you
  (`Release v1.0.2`), builds on a Windows runner with `agent-harness`'s `main` from GitHub, which
  the app always works with, checked out beside this repository as `file:../agent-harness`
  expects, and publishes with the workflow's own token. A higher version already in
  `package.json` (raised by hand, or by a run that failed before releasing it) is released as it
  is, so after a failure fix the cause and start a new run with the same choice. Start a **new**
  run: **Re-run jobs** replays the failed run's old commit, and stops at once when `master` has
  moved on. It releases what is on GitHub's `master`, so push first, and pull afterwards to get
  the version commit. From a terminal: `gh workflow run release.yml -f bump=patch -f notes="What changed"`.
- Or on your computer: raise `version` in `package.json`, commit, push `master`, then
  `npm run release`, which builds with your `../agent-harness` and publishes with `GH_TOKEN` if
  set, else the GitHub CLI's sign-in (`gh auth login`).

It first refuses what would publish a broken release: no update token, a classic or wrong token, one
with under 30 days left, a version not above the latest release's, uncommitted changes, or `master`
not pushed (GitHub tags the release on its `master`). Then it builds the installer and publishes it
as release `v<version>`: a draft first, which installed copies do not see, then the installer, its
`.blockmap` and `latest.yml` (what installed copies check for updates) uploaded to it, then
published at once. A draft left by a run that failed while uploading is replaced on the next run.

**Nightly builds**: the **Nightly** workflow (`.github/workflows/nightly.yml`) builds `master` every
night at 09:00 UTC (3 am in Chicago in winter) with `agent-harness`'s `main`, and publishes it as a
GitHub **prerelease** named for the next release and the day, such as `1.0.3-nightly.20261212`
(`.2`, `.3`, … for another the same day). The version goes only into the build: `package.json` and
`master` are left as they are. Only the 3 newest nightlies are kept: each new one deletes the older
ones and their tags. No two nightlies are built from the same commits: a night when a nightly on
GitHub was already built from `master`'s commit and `agent-harness`'s `main`'s builds nothing (a
quick check on a Linux runner, without starting the Windows build, and again by `npm run nightly`
right before it builds, so re-running a failed run cannot publish a second one). Its notes link the
changes since the latest release.

- A copy updates to nightlies only with **Settings → Updates → Nightly builds** on. Until
  `settings.json` holds the choice (it is saved with the first setting saved), it is on in a copy
  running a nightly (its installer is among the prerelease's assets) and off in one running a
  release, so a nightly installed by hand over a copy that has settings may need it turned on. On,
  each check takes the newer of the newest nightly and the latest release (`src/main/updater.ts`:
  electron-updater alone would take the newest prerelease even with a release after it), so a
  release made after the newest nightly still arrives. Turned off, a nightly downloading is
  cancelled and one downloaded is not installed; a nightly already running stays until the next
  release, which is always above it (no downgrade).
- Build one now: **Actions → Nightly → Run workflow** (tick **force** to build even from commits a
  nightly was already built from), or `gh workflow run nightly.yml`. On your computer,
  `npm run nightly` checks and builds as `npm run release` does, publishes the same way, and also
  builds nothing from commits a nightly was already built from (with your `../agent-harness`
  checkout's commit); `node scripts/release.mjs --nightly --force` builds one anyway.
- It needs what a release needs, so it fails, rather than ship a copy that cannot update, with no
  update token or one with under 30 days left: a failing nightly is an early warning to renew it.

## How an analysis runs

1. A workspace is created at `%APPDATA%\robot-log-analyzer\analyses\<id>\workspace`.
2. The `robot-log-diagnosis` skill is **copied** into `workspace\.claude\skills\` as a
   snapshot, and the snapshot's version and fingerprint are saved with the analysis.
3. The app runs:

   ```
   claude -p --output-format stream-json --verbose --include-partial-messages
          --setting-sources project          # only the workspace's skill, not ~/.claude
          --permission-mode dontAsk --allowedTools <Settings → Allowed tools>,mcp__rla
          --mcp-config <analysis>\mcp.json --strict-mcp-config   # the app's tools, nothing else
          --add-dir <dump folder>
          --append-system-prompt-file <analysis>\system-prompt.md
          [--model …] [--effort …] [--resume <session>]
   ```

   The system prompt addition tells the agent which dump and robot type it is looking at, to treat
   the dump as read-only untrusted data, to write `report.md` and record its findings, which of
   [the app's tools](#the-apps-tools-mcp) to reach for, and to file skill improvements with them
   instead of editing the skill copy. Your notes on the dump are added too.

4. Events are stored in `analyses\<id>\events.jsonl`. Follow-ups and Continue reuse the session with `--resume`, except after Continue with… moved the analysis to another agent (see Analyses).

### With agy (Antigravity CLI)

The same steps, with agy's conventions:

- The skill is copied into `workspace\.agents\skills\`.
- agy has no system-prompt flag, so the same instructions are written to `workspace\AGENTS.md`, which
  agy loads as an always-on rule. agy truncates rule files above 24 KB: a longer prompt starts with a
  pointer to the full `system-prompt.md`.
- The app runs:

  ```
  agy --print= --input-format stream-json --output-format stream-json
      --add-dir <dump folder>
      --settings <analysis>\agy-settings.json   # permission rules and Orchestrator roles, this run only
      [--model …] [--effort …] [--conversation <id>]
  ```

  The message goes in on stdin as one stream-json line. `agy-settings.json` holds Settings → Antigravity
  → Allow / Deny rules (default: allow `command(*)`; deny `read_url(*)`, `execute_url(*)`,
  `download_url(*)`) plus a `write_file(<dump>\)` deny rule that the app always adds, so agy refuses
  to write into the dump, and an `mcp(rla_rla/*)` allow rule for the app's tools.

- Orchestrator models plan with one model and hand the plan to another. `agy models` lists
  `Orchestrator (Neon)`, `(Carbon)` and `(Argon)`, but the planner set decides what runs, whichever
  is started, so the model pickers show them as one "Orchestrator", as agy's own `/model` does.
  agy has no flag for the pair. Choosing the Orchestrator in Settings → Antigravity → Default model
  shows Orchestrator planner / executor, each a model and an effort, and the app writes them into
  `agy-settings.json` as
  `"orchestrator": {"planner": "Gemini 4 Carbon (High)", "executor": "Gemini 4 Hydrogen (High)"}`.
  These are the key and the names agy's own `/model` saves. agy matches a role by the model's name
  with its level, not by its id, and quietly uses its own choice for a name it cannot match. With
  neither role set, the key is left out, so the pair saved in agy's `/model` applies. An analysis
  continued on Gemini or with roles of its own keeps them in `meta.json` (`agyPlanner`,
  `agyExecutor`), which take the place of Settings' for its turns and its Report translations.
- agy has no flag for an MCP server either: a plugin in `workspace\.agents\plugins\rla\` hands it
  the app's server (agy names it `rla_rla`).
- agy's events (`init`, `step_update`, `result`) are converted to the same shapes as Claude Code's,
  so transcripts look the same. Follow-ups and Continue resume the conversation with `--conversation`.
- Differences: agy also loads your global customizations (`~/.gemini/config`: skills, rules, MCP
  servers), it reports no cost, and headless runs cannot ask for permission (an action that needs
  approval is refused and the run continues).

### With Codex

agent-harness finds Codex where its installer puts it or on the PATH, and asks `codex app-server`
(JSON-RPC on stdio) for its sign-in, plan usage (shown under Settings → Codex and in Continue
with…) and models. It also reads what a run prints (`codexStreamReader`) and its usage limit
(`codexUsageLimit`); see its `docs/codex.md`. Then the same steps, with Codex's conventions:

- The skill is copied into `workspace\.agents\skills\`, which Codex loads as agy does. Handing an
  analysis over between agy and Codex finds it already there.
- The instructions are written to `workspace\AGENTS.md`, which Codex reads as the project's
  instructions, up to 32 KB: a longer prompt starts with a pointer to the full `system-prompt.md`.
- The app runs:

  ```
  codex exec [resume <thread>] --json --skip-git-repo-check
      --ignore-user-config                                   # not ~/.codex/config.toml
      -c approval_policy="never" -c sandbox_mode="workspace-write"
      -c windows.sandbox="<from config.toml, else unelevated>"   # Windows only
      -c mcp_servers.rla.url="<this run's URL>"
      -c mcp_servers.rla.default_tools_approval_mode="approve"
      [-m …] [-c model_reasoning_effort="…"] -
  ```

  The message goes in on stdin (`-`). `--ignore-user-config` keeps out your Codex config (its MCP
  servers, plugins such as computer use, notify hooks, default model) as `--setting-sources project`
  does for Claude Code; only its Windows sandbox is passed on, because `codex exec` refuses every
  command without one. Nothing can be approved headless, so nothing is asked: the workspace-write
  sandbox lets commands write only in the workspace and the temp folder (the dump stays as it is)
  and gives them no network, and the app's own tools are approved for the run.

- Codex's events (`thread.started`, `item.started` / `item.completed` for each reply, command, MCP
  tool call and file change, `turn.completed` / `turn.failed`) are converted to the same shapes as
  Claude Code's. Follow-ups and Continue resume the thread with `codex exec resume`.
- Codex reports no cost. When it stops on its usage limit ("try again at 3:04 PM"), the analysis
  says when it lifts.

### The app's tools (MCP)

The app serves tools to the agent on its own MCP server (`rla`), running in the app, so they use
the same VOS login, trusted certificate and caches as the window. It listens on `127.0.0.1` only,
on a port the system picks. Each agent run is given its own address (`/mcp/<secret>`), which names
the analysis: the tools answer about that analysis' dump, robot and location only, and the address
stops working when the run ends. Requests from web pages (with an `Origin` header) are refused.

| Tool                   | What the agent gets                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vos_errors`           | this robot's VOS Error History for any window, not only the one in the system prompt: did it happen before, did it come back (to "now")?                                                                          |
| `vos_events`           | the VOS event trace for this robot or all: faults, VOS operations (offline/online, reset, by whom), hardware events (e-stop, bumper, buttons). VOS 1.4.0+                                                         |
| `fleet_faults`         | one fault code on every robot, by robot and by position (2 m squares, or around a point): this robot, or a spot, rack or the site? From the event trace, or on older VOS servers from every robot's Error History |
| `robot_history`        | this robot's other dumps in the library (same IP, same location) and their analyses with findings                                                                                                                 |
| `search_analyses`      | earlier analyses by fault code, category or text in their title, findings or report                                                                                                                               |
| `read_report`          | another analysis' report and findings                                                                                                                                                                             |
| `record_findings`      | saves this analysis' conclusion in fields (see Findings above)                                                                                                                                                    |
| `skill_suggestions`    | the skill changes already proposed and not dismissed                                                                                                                                                              |
| `suggest_skill_update` | files a proposed skill change for the Skill page's Ideas, or adds this analysis to one already filed                                                                                                              |

Times go in and come out on the robot's clock, like its log timestamps. The robot is matched by
IP: `robot_code` in `params-v9.json` names the model (every M100 at a site can share one), and VOS
can list robots sharing a VIN. Transcripts show the tools by what they do (VOS errors, Fleet
faults, …), for agy and Codex too.

## VOS (Vehicle Operation Suit)

The app reads the same server the VOS desktop app uses (**Locations** → VOS; **Detect** copies the server
and user from the installed VOS app; see the password below). It never changes anything on that
server ([tickets](#tickets) go to another one); it calls:

| Call                                  | Used for                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /project/info`                   | the server's project code and name (no sign-in): which site it is, and the location's name         |
| `POST /ops/login`                     | log in with your VOS user; the token is kept in memory                                             |
| `POST /faas/sys/getRobotsInfo`        | find the dump's robot by IP (then by robot code) → its VIN                                         |
| `POST /faas/faultReport/page`         | the robot's Error History, newest first, paged                                                     |
| `POST /faas/logback/download`         | an error's captured error log (zip), when you click **Error log**                                  |
| `POST /faas/sys/allip`                | all robots with IP and categories (event trace filters)                                            |
| `POST /faas/nreport/event-trace`      | the event trace: faults, VOS operations, hardware events, 50 a page                                |
| `POST /faas/event-timeline/export`    | the event trace as xlsx, when you click **Export**                                                 |
| `GET /faas/log/getLogModules`         | the log modules a robot offers (**Download logs**)                                                 |
| `POST /faas/log/downLog`              | the robot's logs around a time (.tar.gz), when you click **Download**                              |
| `WSS /ws/interface?source=qs&no=<ip>` | a robot session for the phone link: status pushes and the robot's commands, as Standalone Tool 9.0 |

- The robot is matched by the dump's IP, then by `robot_code`. If neither matches, enter the VIN in
  the dump panel. The IP comes from the dump's folder name (`<ip>_<yymmddhhmmss>`, or a folder above
  it); when that has none, from the logs folder inside it named that way, the address of the
  interface with the default route (`wifi.log` holds `route -n`, `ifconfig.log` the interfaces), or
  the `robotNo` in `nav_client`'s pm2 agent logs. The dump's details show which one it came from.
- **Clocks.** A dump's **Collected** time is the robot's own clock: the logs folder the robot names
  when it collects them (`<ip>_<yymmddhhmmss>` inside the dump), else the dump folder's name. The
  robot's UTC offset comes from the dump's log lines (pm2 agent `-07:00`, qdevice logs `(-7h)`).
  For a VOS download the dump folder's own time is the time asked for, on the clock of the computer
  that asked, and shows as **Asked for**. VOS sends error times in UTC; the app shows them on this
  computer's clock and compares them with a dump's collection as instants, so robots in other time
  zones line up. The agent gets the dump's VOS errors on the robot's clock, like its log timestamps.
  Caches fetched before this have no UTC times: **Refresh** a dump's VOS errors to get them. The app
  reads this computer's time zone when it starts, so restart it after changing the time zone.
- **VOS errors → All robots** (the default) is VOS's Statistical Report → Event Trace: faults
  (started / recovered) on the left, VOS operations and hardware events (e-stop, safety bumper,
  START / RESET buttons, lock, CE mode) on the right, newest first, older events loading as you
  scroll (also in a robot's **Events**). Filter by window (1 h – 14 d), bot kind (e.g. M5, C56),
  robot category, one robot, event type and code / action text; **Export** saves VOS's xlsx export
  to Downloads. **Robot timeline →** on an event opens that robot's timeline with the event's time
  marked.
- The event trace needs VOS server **1.4.0** or newer. Older servers answer it with HTTP 404, so
  the app says the server has no Event Trace, with the version from `GET /faas/sys/program/versions`.
  It asks again after 10 minutes, in case the server was upgraded. A robot's Error History
  (Timeline, List) works on older servers too.
- Pick a robot to see its Error History on a timeline (**Events** shows its event trace for the
  same window): one lane per error code
  (in order of first occurrence), a bar from each error's start to its end (red: still active), and
  how many errors started per interval on top. Pick a window of 1 h – 7 d and move it with ◀ ▶ or
  the end-time field; hover for details, click a bar for its error log. **List** shows the same
  errors as a table. VOS can't filter by time, so the app pages back from the newest error to the
  window's start (up to 5,000 errors) and keeps those pages for 2 minutes; **Refresh** reloads.
- **Timeline** in a dump's VOS panel opens that robot's timeline around the dump, with its
  collection time marked.
- The VOS errors page refreshes itself every minute (Settings → VOS → **Auto refresh**: off, or
  30 s – 10 min): the robot list, and a time window that reaches the present, whose end moves on
  with the time. A window moved into the past stays as it is, and an event list scrolled down to
  older events waits until it is back at the top. Nothing is reloaded while the app is minimized.
- **Error log** (on the VOS errors page and on each row of the dump panel) downloads the log VOS
  captured one minute after the error (program log, original images, system log, basic info) into
  your Downloads folder, the same as **Download log** in VOS's Robot Logs app. VOS keeps these while
  its disk has room. **Add to library** extracts the zip into the log library, so it shows up under
  Log dumps if it contains robot logs. Errors fetched before this feature have no error-log id:
  **Refresh** the dump panel to get the buttons.
- **Download logs** downloads a robot's own logs around any time, the same as **Download** in VOS's
  Robot Logs app: pick the time, 1 – 15 min before and after (default 15) and the modules (program
  logs, robot basic info, system logs; all by default, image modules marked). VOS collects the logs
  from the robot first, so the robot must be online and the download can take minutes to start;
  the `.tar.gz` VOS sends is saved to Downloads under VOS's name for it, `<ip>_<yymmddhhmmss>.tar.gz`
  with the time asked for (**Add to library** extracts it). It is offered:
  - on **Log dumps** → **From VOS** (search the robot by IP, code or VIN; time: now),
  - on a robot's timeline: **Download logs** in its header (time: now, or the dump / event time it
    was opened at) and **Robot logs** on a selected error (time: the error's start),
  - on every event of the event trace (All robots and a robot's **Events**): faults started and
    recovered, VOS operations and hardware events (time: the event's). Download & analyze also
    tells the agent what VOS recorded (the event, its robot, time and details), and fills in the
    fault code for fault events.
- **Download & analyze** does the same download, then extracts it into the log library and starts an
  analysis on the new dump as soon as it is there: the question (Root cause, Specific fault, Health
  check or your own), fault codes (pre-filled from the error or event), the agent (default from
  Settings) with its model from Settings, and the diagnosis skill. The message tells
  the agent the time and the window downloaded. The dump's VOS errors are fetched first (when
  Settings → VOS → **Fetch VOS errors automatically** is on), so the agent gets them too. You can
  close the dialog meanwhile: the analysis still starts, and opens by itself if the dialog is still
  open.
- Errors from _hours before collection_ (setting, default 2 h) until 10 min after are "around the
  collection": listed first and added to the agent's system prompt. The app caches ±24 h more
  around that, in case the VOS clock is in another time zone.
- VOS servers refuse sign-ins from VOS clients older than the server. The app signs in with the
  version of the VOS app installed on the same computer (`resources\app\.release\main\version\info`
  in its install folder), so when VOS says to upgrade the client, upgrade the VOS app. It sends its
  own client id (`data\vos-client.json`), not the VOS app's.
- VOS servers use a self-signed HTTPS certificate. **Test connection** shows its fingerprint;
  after you trust it, the app accepts exactly that certificate for VOS and nothing else.
- The password is encrypted with Electron `safeStorage` (Windows DPAPI / macOS Keychain) in
  `data\vos-credentials.json`.
- A location with no password of its own signs in with the one the VOS app saved, when the VOS app
  remembers a login (its **Remember password** when signing in) for the same server and user:
  `VOSLoginRememberMe` in its `config.json` (`%APPDATA%\VehcileOperationSuit\`, the VOS app's
  spelling), where VOS keeps it unencrypted. It is read at every login and never copied, so a
  password changed in the VOS app works here too; the password field says when it is in use. A
  password entered in **Locations** is used instead. The VOS app remembers one login, so other
  servers need their password entered here.
- **The project is the site:** each VOS server has its own project code (VOS → Project Settings),
  which `GET /project/info` gives without signing in. A location keeps its server's code, and its
  name is the project's name: **Locations** reads the project whenever the server entered changes
  (and when a location is opened), the app reads every location's at startup and after each
  sign-in to VOS, and a project renamed in VOS renames its location. Two locations can't have
  the same project; two sites whose servers have the same address on their own networks are still
  two locations. A server that doesn't answer leaves its location as it was; a new location is
  named after its server's address until the server answers. That request accepts any
  certificate, as the VOS app does: it carries no token or password, and its answer only names the
  site. Everything else goes to a location's own server with the certificate trusted for it.
- **Another site:** the app looks at the VOS app's `config.json` every 15 s (and when its window
  comes to the front), reading it only when it changed. When the VOS app has signed in again
  (kept in `data\vos-app-server.json` with the project its server answered with, so a sign-in
  while this app was closed counts too), the app reads that server's project, and its code says
  which site this is:
  - The same site as at the last sign-in: nothing to do.
  - A site visited before (a location has its project; a location whose server never answered
    is matched by address and takes the code): if its VOS server moved to another address, the
    location takes the VOS app's. Then a card in the bottom-right corner offers **Switch to …**,
    unless that location is active or all locations are listed. Not on the first look (nothing
    seen before), only after a change. **Always switch** switches and turns on Settings → VOS →
    **Switch without asking**: from then on the app switches to that location by itself and the
    card says **Switched to …** for 30 s, with **Back to …** (the location active before).
  - A new site (no location has its project): the card offers **Add location**. One click adds a
    location named after the VOS project, with the VOS app's server and user, its saved password
    and this computer's time zone, switches to it and opens it in **Locations**, where **Test
    connection** shows the certificate to trust. New sites are always asked about.

  **Not now** hides it until the VOS app signs in to another site. When the window isn't in
  front, a system notification says so too (not at startup, when the window is opening anyway).
  Settings → VOS → **Follow the VOS app to other sites** turns the offers off (locations still
  follow their projects' names and addresses).

- **raw** in the dump panel opens the first page of VOS's answer, to check the parsing if a VOS
  update changes the format.

### Tickets

**Submit ticket** on an analysis (`src/main/tickets.ts`) creates the ticket where VOS's **Ticket
Submission** app creates its own: on the VOS cloud server the VOS app is set to
(`StoreCloudServerKey` in its `config.json`; there is one for China and one for elsewhere), under the
location's project code. VOS reads each project's tickets from there, so a ticket submitted here is in
VOS for everyone signed in to that site, with its files, comments and status.

| Call                                                | Used for                                                         |
| --------------------------------------------------- | ---------------------------------------------------------------- |
| `POST /api/external/ticket/attachments/presign-put` | an address to upload one file to, then a `PUT` of the file there |
| `POST /api/external/ticket/cases`                   | create the ticket                                                |
| `POST /api/external/ticket/cases/detail`            | where a ticket submitted here stands, when its analysis is open  |

- It needs the VOS app (1.4.0 or newer) on this computer: request bodies are encrypted with the key
  the VOS app carries, read from its install folder each time and never kept here. It needs no VOS
  sign-in, and works away from the site network.
- The ticket is a vehicle software ticket with the fields VOS's form sends, visible to the customer
  like those. The submitter is the location's VOS user.
- The description starts short: the cause, the robot, the fault codes, when and where. **Rewrite with
  AI** (`src/main/ticketRewrite.ts`) has the analysis' agent and model rewrite it in a one-shot run
  outside the conversation, without tools. It takes facts only from the description, your request and
  `report.md`. Nothing is sent to VOS until you submit.
- The files go up first. If one fails, or you cancel, no ticket is created. If the server doesn't
  answer when the ticket itself is sent, it may exist all the same: the app says so and doesn't try
  again by itself.
- **View in VOS**, or a click on the ticket's number, opens Ticket Submission in the VOS app and copies
  the number to paste into its search box: VOS can't be told to open one ticket. The VOS app lists the
  tickets of the site it is signed in to.
- The tickets are kept in the analysis' `meta.json`. Deleting the analysis leaves them in VOS.

## Phone link (FloorPilot)

The companion phone app lives in its own repository,
[FloorPilot](https://github.com/quick-tips/floor-pilot) (Expo). It does what VOS's **Standalone Tool
9.0** does, through this app:

```
phone ──(Wi-Fi or Tailscale, sealed requests)──> this app ──(VOS login, pinned certificate)──> VOS ──> robot
```

- **Turn it on:** **Settings → Phone link** (off by default). It listens on port 47615 (Settings)
  on every network of this computer; Windows asks once whether to allow the app on private
  networks. **Pair a phone** shows a QR code holding this computer's addresses (LAN first, then
  Tailscale) and a new 32-byte key for that phone. The phone shows up under **Phones** once it
  calls in; **Forget** ends its access. Unused pairing codes expire after 15 minutes.
- **Security:** every request is sealed with AES-256-GCM under that phone's key (`src/shared/phone.ts`,
  `src/main/phone/envelope.ts`), so the link is plain HTTP and needs no certificate on the phone.
  A request that doesn't open under a paired phone's key gets HTTP 401 and nothing else. Requests
  more than 5 minutes off this computer's clock, repeats of one already seen, and anything a web
  page sends (an `Origin` header) are refused. Keys are stored encrypted with `safeStorage`
  (`data\phone-devices.json`). Every parameter is checked again here (`src/main/phone/methods.ts`).
- **Robots:** a robot session is the WebSocket VOS's own apps open,
  `wss://<vos>/ws/interface?source=qs&no=<robot ip>&token=<login token>`. VOS hands the commands
  to the robot's agent, which passes them to `nav_client` (`vos_interface.py`, ZeroMQ port 7776;
  robot logs: `Received qs data`). The app reads the VOS server's certificate once, checks it
  against the fingerprint trusted in **Locations**, then trusts exactly that certificate for the
  session (`src/main/phone/robotLink.ts`). The phone polls the session about once a second; a
  session nobody asks about for 45 s is closed. Commands seen in robot logs and used:
  `query_robot_capability` (the robot's own list of actions and their parameters, which the
  phone turns into buttons and forms), `request_control_permission`, `execute_nav_command`,
  `register_or_unregister` (online / offline), `request_operate_remote` (remote control on / off)
  and `remoteControl` (the joystick). The robot's live state comes as `getRobotInfo` pushes.
- **Remote control:** while a button is held, the phone calls every 100 ms; this app sends
  `remoteControl` every 100 ms and stops after 300 ms without a call; the robot stops itself 200 ms
  after the last command. Speeds as the Standalone Tool: 250 or 1000 mm/s, turning at 250 mrad/s.
  Ending a session leaves remote control, as the Standalone Tool does. Commands carry the robot's
  own time (from its `getRobotInfo` timestamp): a robot ignores a move stamped more than 8 s off its
  clock (`manual_ctrl_delay_threshold`), without an error. When the robot refuses a
  `remoteControl`, its answer goes to the phone (`driveError`), which shows it on the Drive tab.
- **Download & analyze from the phone** is the window's (robotLogs.ts): every log module the robot
  offers, ±5–15 min around the incident (now or up to an hour ago, on this computer's clock), the
  question and message built by `src/shared/templates.ts` like the window's, the default agent or
  the one chosen. The phone offers only the agents whose CLI is on this computer (`agents`, asked
  each time it shows the choice; it only looks for the files, without running them). The phone
  follows the download and opens the analysis, its findings and report.
- **Log dumps and their photos & videos:** FloorPilot's Logs tab lists the library's dumps for the
  site (`dumps`, newest collected or newest added first), opens one with its details, analyses and
  photos and videos (`dump`, with thumbnails from `media.thumbs` and a 1600 px picture from
  `media.view`), and adds photos and videos taken or picked on the phone: `media.begin`, then the
  file in 512 KB pieces (`media.chunk`, sealed like every request), then `media.finish`, which names
  it as free in the dump's `_media` folder and dates it when it was taken. A piece sent again (its
  answer lost) is written again harmlessly; an upload the phone stops sending for 30 minutes is
  dropped with what came of it (`src/main/media.ts`). `media.remove` moves one to the Recycle Bin.
- **Photos & videos while the logs download:** for robot logs the phone has downloaded into the
  library (Download & analyze), photos and videos can be sent before the download finishes:
  `media.begin` with the download's `jobId` instead of a `dumpId`. Until the logs are a dump they
  are kept in `phone-media\<job id>\` in the app data directory, and the phone's `jobs` lists them
  (with thumbnails from `media.thumbs` and the `jobId`). As soon as the download is extracted into
  the library they move into the new dump's `_media` folder, before its VOS errors are fetched and
  the analysis starts, so the agent sees them; the job then carries the `dumpId`, and one still
  being sent goes straight into the dump. While the phone is still sending (a file began, sent a
  piece or finished in the last 10 s), the analysis waits for them, at most 3 minutes; the jobs
  list says so. If the logs don't reach the library (the download or the
  extraction fails), they go into a `FloorPilot photos - <robot> <time>` folder in Downloads, which
  the phone is told; so do any left from a download that the app was closed during, when it next
  starts. Logs only downloaded (an event's Download logs, saved into Downloads and no dump) take
  photos and videos too: staged the same way while they download, then moved into that folder
  beside the saved logs, where later ones go straight in. The job's `takesMedia` tells the phone
  when it can send them. Robot logs downloaded from this window (Robot Logs → Download, with or
  without analysis) are followed the same way, as a job the phone's `jobs` lists with
  `byComputer`, so photos and videos can be taken for them as well (`src/main/phone/jobs.ts`).
- **Downloads on this computer:** FloorPilot's Logs tab shows what this computer is downloading or
  adding to its library, from the jobs list (`library.jobs`): robot logs from VOS, whether started
  here or from a phone, archives being extracted and folders being copied in, with how far each
  is, and those finished in the last hour (with their errors). Exports aren't listed. Robot logs
  carry the download as `jobs` lists it (`download`), for the phone to send photos and videos for
  them from there.
- **Robot cameras:** the robot's IPU camera picture for the phone's IPU and Drive tabs, as VOS's
  IPU debug page (and the Standalone Tool's IPU Image) gets it, for a phone that can't reach VOS
  itself (Expo Go, or off the site network): `camera.list` asks the robot's agent through VOS's
  proxy (`/proxy/agvproxy/agent/ui/camera`), `camera.open` opens VOS's `/agent/ui/ws` WebSocket
  here with the trusted certificate and keeps the newest JPEG frame (10 a second), and
  `camera.frame` hands it to the phone, waiting up to a second for a new one
  (`src/main/phone/camera.ts`). A stream the phone stops asking about for 10 s is closed.
- **VOS logins for the phone:** `vos.logins` gives a paired phone every location's VOS login
  (server, user, password, trusted certificate, and the VOS app version installed here; the
  password is the location's own, else the one the VOS app saved for it), so it can
  sign in to VOS by itself, as FloorPilot's own VOS sites. FloorPilot asks for them when it pairs,
  and from its Settings. The password leaves this computer only sealed under that phone's key;
  the phone keeps it in its secure storage. Forget the phone here to stop it asking again.
- Not on the phone yet: the Standalone Tool's map view, script module, voice settings, disk
  cleanup and tickets.

## Quicktron Picks and WES reports

The **Quicktron picks** and **WES reports** pages moved out of FloorDesk after 1.0.1 into
**FloorPicks** (the `floor-picks` repository next to this one): a web app with its own server, set
up once on the site network and opened from any browser there, the floor screen and big TV
included. Its README covers setting it up and moving a site's settings over.

Before updating FloorDesk past 1.0.1, note each location's Central Control address, days off and
WES database server and user from **Locations**: the new version drops them from its settings when
it next saves them. FloorDesk no longer uses `data\picks-cache\` or `data\wes-db-credentials.json`;
FloorPicks can reuse `picks-cache\<location id>.central.json` to skip its first backfill, after
which both can be deleted.

## One skill copy for the app, Claude Code and Antigravity

The `robot-log-diagnosis` skill lives in this repository at `skills/robot-log-diagnosis/` and is
committed and packaged with the app:

- **In development (`npm run dev`)**: the Skill page edits `skills/robot-log-diagnosis/` in the
  repository directly, so edits from the app, Claude Code, Antigravity or any editor land in the
  same files and show up in `git status` (and the Scripts tab's uncommitted-change badges).
- **In packaged builds**: `skills/robot-log-diagnosis/` ships unpacked in `resources/skills/` and
  seeds a writable copy at `%APPDATA%\robot-log-analyzer\skills\robot-log-diagnosis` (automatically
  refreshed on app updates while unmodified).
- **Claude Code**: **Install to Claude Code** on the Skill page puts a link (a directory junction
  on Windows, no admin rights needed; a symlink on macOS) at `~/.claude/skills/robot-log-diagnosis`
  pointing to the app's skill folder. An existing folder there is replaced after confirmation.
- **Antigravity**: `~/.gemini/config/skills.json` lists the parent `skills` folder, so agy sees
  `robot-log-diagnosis` directly:

  ```json
  { "entries": [{ "path": "C:/Users/<you>/Documents/GitHub/floor-desk/skills" }] }
  ```

  Use an absolute path: agy 1.5.15 on Windows logs `must be an absolute path` for `~/...`.

- Analyses are unaffected: each still runs on its own snapshot copied into its workspace, which
  takes precedence over the global skill in both tools.
- Import and export recognise links: importing a linked copy back, or exporting onto the link or
  into the skill folder itself, does nothing instead of deleting the real copy.

## Data locations (`%APPDATA%\robot-log-analyzer` on Windows, `~/Library/Application Support/robot-log-analyzer` on macOS)

The folder keeps the app's former name, as `package.json`'s `name` and the `appId` do
(`electron-builder.yml`), so renaming the app moved nothing.

| Path                          | Contents                                                                                                                                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data\settings.json`          | Settings and configured locations (`locations[]`, `activeLocationId`)                                                                                                                                         |
| `data\robot-types.json`       | Robot types, rules, notes                                                                                                                                                                                     |
| `data\library.json`           | Dump index (location, overrides, notes, extracted archives)                                                                                                                                                   |
| `data\vos-errors\`            | Cached VOS Error History per dump (`<dump id>.json`, `.raw.json` = VOS's answer)                                                                                                                              |
| `data\vos-credentials.json`   | VOS passwords per location, encrypted                                                                                                                                                                         |
| `data\vos-app-server.json`    | The VOS app's last sign-in looked at: its server, that server's project code and a hash of its sign-in (for **Another site**)                                                                                 |
| `data\skill-suggestions.json` | Skill changes agents proposed (Skill → Ideas), with the analyses that ran into each                                                                                                                           |
| `data\phone-devices.json`     | Phones paired with the phone link, each with its key encrypted                                                                                                                                                |
| `skills\robot-log-diagnosis\` | Packaged app's writable skill copy (dev mode edits the repo's `skills\robot-log-diagnosis\` directly)                                                                                                         |
| `library\`                    | Default location's copied / extracted dumps (configurable per location)                                                                                                                                       |
| `libraries\<location>\`       | Default library folder for additional locations (configurable per location)                                                                                                                                   |
| `archive-backups\`            | Imported archives moved out of the way, when that setting is on and no folder is set                                                                                                                          |
| `analyses\<id>\`              | `meta.json` (with the findings), `events.jsonl`, `system-prompt.md`, `mcp.json` (Claude Code) or `agy-settings.json` (agy), `translations\`, `workspace\` (report.md, scratch; `AGENTS.md` for agy and Codex) |

The bundled `robot-log-diagnosis` skill ships with the app, along with three built-in robot types:

| Type           | Detection                                                           | Notes for the agent                               |
| -------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| Quicktron M5   | `robot_type_name` = `M5`                                            | Reference model the skill was written from        |
| Quicktron M100 | `robot_type_name` = `M100`, or `robot_type_code` starts with `M100` | Skill not yet checked on M100: report differences |
| Quicktron C56  | `robot_type_name` = `C56`, or `robot_type_code` starts with `C56`   | Skill not yet checked on C56: report differences  |

The M100 and C56 rules are guesses until real dumps confirm them. The Robot types page lists the values
actually seen in your dumps.

**Skill layout:** one skill (`robot-log-diagnosis`) holds the workflow, fault playbooks,
scripts, references and any sub-skills. Model-specific facts go in each robot type's **Notes for
the agent**, which are added to the agent's instructions.

**New models:** when a dump's `robot_type_name` matches no robot type, the Robot types menu shows
an "N new" badge. The Robot types page and the dump's detail panel then offer **Create type**,
pre-filled with a matching rule and the vendor of an existing type from the same
chassis family (`robot_type`, e.g. QINGLUAN).

## Code map

```
skills/          bundled robot-log-diagnosis skill (playbooks, references, scripts, sub-skills)
src/shared/      types + the IPC API contract (window.api), vos.ts time-window helpers
  i18n/          the interface's languages: t() keyed by the English text, zh-CN.ts its Chinese
src/main/        Electron main process
  agent.ts       runs the agent CLI headless, parses stream-json, stores transcripts
  agents.ts      the agent CLIs through agent-harness: where each is, status, usage, models
  agy.ts         agy command line, permission settings, agy → Claude stream-json conversion
  codex.ts       Codex's command line (codex exec), and its events → Claude stream-json
  convert.ts     agy's and Codex's events → Claude Code stream-json, as transcripts store them
  library.ts     dump discovery, archive extraction, import/copy
  media.ts       a dump's photos & videos: adding, phone uploads, thumbnails, the rla-media: protocol
  dumpExport.ts  a dump folder → .tar.gz or .7z (bsdtar), with progress and cancel
  robotTypes.ts  robot types + detection rules
  robotLogs.ts   robot logs from VOS → library → analysis (Download & analyze)
  mcp/           the app's MCP server for analyses: loopback server, per-run URLs, the tools
  phone/         the phone link: sealed LAN server, paired phones, VOS robot sessions, phone jobs
  skillSuggestions.ts skill changes agents proposed (suggest_skill_update), for the Skill page
  skill.ts       robot-log-diagnosis skill (files, scripts, import/export, workspace snapshot)
  skillVersion.ts SKILL.md frontmatter: reading and bumping metadata.version
  settings.ts    settings (an empty CLI path means the installed one is found)
  links.ts       links and paths in an analysis' conversation and report: found and opened
  oneShot.ts     one prompt, one reply from an analysis' agent, outside its session and without tools
  ticketRewrite.ts a ticket's description rewritten by the analysis' agent, before it is submitted
  translate.ts   one-shot report translation with the analysis' agent, cached per language
  updater.ts     the app's own updates, from this repository's GitHub releases (electron-updater)
  vos.ts         VOS client: login, pinned certificate, robot matching, Error History cache
  ipc.ts         IPC handlers
src/preload/     exposes window.api
src/renderer/    React UI (pages/, components/, lib/)
scripts/i18n.mjs     npm run i18n: every text the code shows has its Chinese, and none is left over
scripts/release.mjs  npm run release: checks, builds and publishes a release (see Updates);
                     npm run nightly: the same as a prerelease, keeping the 3 newest nightlies
.github/workflows/release.yml  the Release workflow: npm run release on a Windows runner
.github/workflows/nightly.yml  the Nightly workflow: npm run nightly each night something changed
```
