# Robot Log Analyzer

Desktop app (Electron + React + TypeScript) for organizing robot log dumps and analyzing them with a
Claude agent that uses **skills** you can view and edit in the app.

- **Log dumps:** a library of dump folders. It watches folders such as `Documents\Logs`, accepts
  drag & drop or browse, copies dumps into the library, and auto-extracts `.tar.gz` / `.7z` / `.zip`
  archives.
- **Robot types:** each dump is auto-detected from its `params-v9.json` (`robot_type_name`,
  `robot_type`, `robot_code`, …) using rules you define, and you can override the type per dump.
  Each robot type has its own set of skills and notes for the agent.
- **Analyses:** pick a dump, describe the problem (or use a template), and the agent investigates
  using that robot type's skills. Tool calls, camera frames it opens, and its reasoning stream live;
  it writes a `report.md` (Report tab, export to `.md`). Ask follow-ups in the same session.
- **Skills:** the app keeps its own skills library. You can browse a skill's files (`SKILL.md`,
  `scripts/`, `references/`), edit them with syntax highlighting and Markdown preview, create,
  duplicate, import from `~/.claude/skills`, export, or install back to Claude Code.

## Requirements

- Node.js 20+ (developed with Node 24)
- [Claude Code](https://code.claude.com) installed and signed in (`claude` in a terminal once).
  Analyses run your installed CLI headless, using your existing login.
- Python 3 on PATH (the Quicktron skill's `agvlog.py` uses it)

## Run

```powershell
npm install
npm run dev          # development, hot reload
npm run build:win    # installer in dist/
```

Use a separate profile (settings, skills, analyses) for testing:

```powershell
$env:RLA_USER_DATA = "C:\tmp\rla-test"; npm run dev
```

## How an analysis runs

1. A workspace is created at `%APPDATA%\robot-log-analyzer\analyses\<id>\workspace`.
2. The selected skills are **copied** into `workspace\.claude\skills\` as a snapshot, so each analysis
   records exactly which skill version it used.
3. The app runs:

   ```
   claude -p --output-format stream-json --verbose --include-partial-messages
          --setting-sources project          # only the workspace's skills, not ~/.claude
          --permission-mode dontAsk --allowedTools <Settings → Allowed tools>
          --add-dir <dump folder>
          --append-system-prompt-file <analysis>\system-prompt.md
          [--model …] [--effort …] [--resume <session>]
   ```

   The system prompt addition tells the agent which dump and robot type it is looking at, to treat
   the dump as read-only untrusted data, to write `report.md`, and to suggest skill improvements in
   its reply instead of editing the skill copies.
4. Events are stored in `analyses\<id>\events.jsonl`. Follow-ups reuse the session with `--resume`.

## Data locations (`%APPDATA%\robot-log-analyzer`)

| Path                    | Contents                                                                           |
|-------------------------|------------------------------------------------------------------------------------|
| `data\settings.json`    | Settings                                                                           |
| `data\robot-types.json` | Robot types, rules, skill assignments, notes                                       |
| `data\library.json`     | Dump index (overrides, notes, extracted archives)                                  |
| `skills\<skill>\`       | Skills library (edited in the Skills page)                                         |
| `library\`              | Copied / extracted dumps (configurable)                                            |
| `analyses\<id>\`        | `meta.json`, `events.jsonl`, `system-prompt.md`, `workspace\` (report.md, scratch) |

On first launch, the app imports the skills in `~/.claude/skills` and watches `Documents\Logs` if it
exists. It also creates three robot types that share the `quicktron-agv-log-diagnosis` skill:

| Type           | Detection                                                           | Notes for the agent                               |
|----------------|---------------------------------------------------------------------|---------------------------------------------------|
| Quicktron M5   | `robot_type_name` = `M5`                                            | Reference model the skill was written from        |
| Quicktron M100 | `robot_type_name` = `M100`, or `robot_type_code` starts with `M100` | Skill not yet checked on M100: report differences |
| Quicktron C56  | `robot_type_name` = `C56`, or `robot_type_code` starts with `C56`   | Skill not yet checked on C56: report differences  |

The M100 and C56 rules are guesses until real dumps confirm them. The Robot types page lists the values
actually seen in your dumps.

**Skill layout:** one shared skill holds the workflow and fault playbooks. Model-specific facts go in
each robot type's **Notes for the agent**, which are added to the agent's instructions.

**New models:** when a dump's `robot_type_name` matches no robot type, the Robot types menu shows
an "N new" badge. The Robot types page and the dump's detail panel then offer **Create type**,
pre-filled with a matching rule, plus the vendor and skills of an existing type from the same
chassis family (`robot_type`, e.g. QINGLUAN).

## Code map

```
src/shared/      types + the IPC API contract (window.api)
src/main/        Electron main process
  agent.ts       runs Claude Code headless, parses stream-json, stores transcripts
  library.ts     dump discovery, watching, archive extraction, import/copy
  robotTypes.ts  robot types + detection rules
  skills.ts      skills library (files, import/export, install into workspaces)
  settings.ts    settings + Claude CLI detection
  ipc.ts         IPC handlers
src/preload/     exposes window.api
src/renderer/    React UI (pages/, components/, lib/)
```
