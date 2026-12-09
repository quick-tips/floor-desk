// Types shared by the main process, preload and renderer.

/** Agent CLI that runs an analysis: Claude Code (`claude`) or the Antigravity CLI (`agy`). */
export type AgentKind = 'claude' | 'agy'

/** The single diagnosis skill used by every analysis (all playbooks, scripts and sub-skills live inside it). */
export const SKILL_ID = 'robot-log-diagnosis'
/** Previous folder name of the diagnosis skill, migrated automatically on launch. */
export const LEGACY_SKILL_ID = 'quicktron-agv-log-diagnosis'

export const AGENT_LABELS: Record<AgentKind, string> = {
  claude: 'Claude Code',
  agy: 'Antigravity (agy)'
}

export type PicksSeasonSetting = 'server' | 'none' | 'fall' | 'christmas'

export const DEFAULT_PICKS_SERVER = 'http://192.168.54.148:7001'

/**
 * Where a location's Quicktron Picks numbers come from: the Quicktron Picks dashboard server, or
 * Quicktron Central Control (the RCS/WES web app), counting completed orders.
 */
export type PicksSource = 'dashboard' | 'central'

/** Weekdays with little or no picking unless a location says otherwise (0 = Sunday): Fri & Sat. */
export const DEFAULT_PICKS_DAYS_OFF = [5, 6]

/**
 * A site the robots and their logs come from. Each has its own VOS server, Quicktron Picks
 * dashboard, library folder and notes for the agent; dumps and analyses belong to one.
 */
export interface Location {
  /** File-name safe: letters, digits and dashes. */
  id: string
  name: string
  /** Folder that dumps added for this location are copied or extracted into. */
  libraryDir: string
  /** VOS (Vehicle Operation Suit) server as host:port, e.g. 192.168.54.162:11015. Empty = not used. */
  vosServer: string
  vosProtocol: 'https' | 'http'
  vosUser: string
  /** Fingerprint ("sha256/…") of a self-signed VOS server certificate the user chose to trust. */
  vosCertFingerprint: string
  /** Which of `picksServer` / `centralServer` Quicktron Picks reads. */
  picksSource: PicksSource
  /** Quicktron Picks dashboard server URL, e.g. http://192.168.54.148:7001. Empty = not used. */
  picksServer: string
  /** Quicktron Central Control URL, e.g. http://10.0.2.253. Empty = not used. */
  centralServer: string
  /**
   * The WES MySQL database (host or host:port, 3306 when left out) the WES reports read, e.g.
   * 10.0.2.253:3306. Empty = not used. Its password is kept encrypted apart from the settings.
   */
  wesDbServer: string
  wesDbUser: string
  /** Weekdays with little or no picking (0 = Sunday … 6 = Saturday), left out of pick averages. */
  picksDaysOff: number[]
  /**
   * The site's local time zone as an IANA name (e.g. America/New_York); empty = not set. Each
   * dump's robot clock is checked against it, and the agent is told when one doesn't match.
   */
  timeZone: string
  /** Site knowledge added to the agent's system prompt for this location's dumps. */
  notes: string
}

/** The address Quicktron Picks reads for a location, by its source; '' = Picks is off there. */
export function picksServerOf(
  loc: Pick<Location, 'picksSource' | 'picksServer' | 'centralServer'>
): string {
  return (loc.picksSource === 'central' ? loc.centralServer : loc.picksServer).trim()
}

/** `Settings.activeLocationId` while every location's dumps and analyses are listed. */
export const ALL_LOCATIONS = '*'

export interface Settings {
  /** Agent CLI preselected for new analyses. */
  agent: AgentKind
  /** The Claude Code CLI executable. Empty finds the one installed (see agent-harness). */
  claudePath: string
  /** Model alias or full id passed to --model. Empty = Claude Code's own default. */
  model: string
  /** Effort level passed to --effort. Empty = default. */
  effort: string
  /** Tools the agent may use without asking (headless runs use --permission-mode dontAsk). */
  allowedTools: string[]
  /**
   * Default target language for generated reports (report.md). Empty = auto (follow prompt/skill);
   * otherwise a code from REPORT_LANGUAGES (e.g. 'zh-CN') or a custom language name (e.g. 'Polish').
   */
  reportLanguage: string
  /** Extra instructions appended to every analysis' system prompt. */
  extraInstructions: string
  /** The sites logs come from (at least one). Changed with the location calls, not saveSettings. */
  locations: Location[]
  /**
   * The location whose dumps, analyses, VOS and Picks the app shows, or ALL_LOCATIONS to list every
   * location's dumps and analyses.
   */
  activeLocationId: string
  /** Copy folders added via drag & drop / browse into the library (otherwise index them in place). */
  copyOnImport: boolean
  /** Move each archive, once extracted into a library, to `archiveBackupDir`. */
  backupArchives: boolean
  /** Where `backupArchives` moves archives. Empty = archive-backups in the app data directory. */
  archiveBackupDir: string
  /** The Antigravity CLI (agy) executable. Empty finds the one installed. */
  agyPath: string
  /** Model id passed to agy --model (see `agy models`). Empty = agy's configured model. */
  agyModel: string
  /** Effort level passed to agy --effort. Empty = default. */
  agyEffort: string
  /**
   * The Orchestrator's planner and executor, as agy's /model saves them: a model's name with its
   * level, e.g. "Gemini 4 Carbon (High)". Sent as `orchestrator` in each run's --settings; they
   * matter only when the model run is an Orchestrator. Empty = agy's own choice for that role.
   */
  agyPlanner: string
  agyExecutor: string
  /** agy permission rules the agent may use without asking, e.g. command(*). */
  agyAllow: string[]
  /** agy permission rules that are always refused, e.g. read_url(*). Writing into the dump is always denied. */
  agyDeny: string[]
  /** Fetch VOS error history automatically for newly found dumps. */
  vosAutoFetch: boolean
  /** Hours of error history before the collection time that count as "around the collection". */
  vosHoursBefore: number
  /** How often the VOS errors page reloads while its window reaches the present, in seconds; 0 = never. */
  vosRefreshSeconds: number
  /** Seasonal theme for the Floor & Big TV screens ('server' follows DATA.season). */
  picksSeason: PicksSeasonSetting
  /**
   * Allow Developer Tools (F12 / Ctrl+Shift+I). Defaults to on when running from source and off in
   * the installed app, which keeps its own settings.
   */
  devTools: boolean
  /** The phone link: paired phones reach this app over the network (src/main/phone). Off by default. */
  phoneLink: boolean
  /** TCP port the phone link listens on, on every network of this computer. */
  phonePort: number
}

/** Settings.phonePort until changed. */
export const DEFAULT_PHONE_PORT = 47615

/** A robot as listed by VOS (/faas/sys/getRobotsInfo). */
export interface VosRobot {
  vin: string
  code?: string
  ip?: string
  type?: string
  /** VOS's robot number; error-log downloads are addressed by it. Kept as VOS sends it. */
  no?: string | number
  /** 0 offline, 1 online, 2 under repair. */
  status?: number
}

/** One row of the VOS "Error History" (/faas/faultReport/page). */
export interface VosFault {
  code: string
  desc: string
  level: string
  /** 1 = active (warning), 0 = cleared, null = unknown. */
  state: number | null
  /** Wall-clock time on this computer's clock when it was fetched: "YYYY-MM-DD HH:mm:ss(.SSS)". */
  startTime: string | null
  endTime: string | null
  /**
   * The same times as epoch ms, when VOS gave an absolute time (it sends UTC). Missing in caches
   * fetched before this field existed; those times are read on this computer's clock.
   */
  startAt?: number | null
  endAt?: number | null
  duration: string
  x?: string
  y?: string
  /**
   * Row id of a top-level fault: VOS captures an error log one minute after it, downloadable with
   * /faas/logback/download. Missing on grouped child rows (VOS offers no download there) and in
   * caches fetched before this field existed.
   */
  logId?: string | number
  robotNo?: string | number
}

/** A robot's errors in a time window, for the VOS errors page. */
export interface VosErrorRange {
  /** Errors active at any point in the window, newest first. */
  faults: VosFault[]
  /** Top-level rows VOS has for this robot and search, over all time. */
  total: number | null
  /** Stopped paging (too many newer errors) before reaching the window's start. */
  truncated: boolean
}

export interface VosErrorRangeQuery {
  /** Location whose VOS to ask; default the active one. */
  locationId?: string
  vin: string
  /** Wall time "YYYY-MM-DD HH:mm:ss", as VOS shows error times. */
  from: string
  to: string
  /** Text for VOS's own Error History search (sent as `name`). */
  keyword?: string
  /** Skip the app's 2-minute page cache. */
  fresh?: boolean
}

/** A robot as /faas/sys/allip lists it (event trace filters), enriched with its bot kind. */
export interface VosFleetRobot {
  ip: string
  code?: string
  /** Bot model kind, e.g. M5, C56, M100. */
  kind?: string
  /** Primary / secondary category, e.g. QINGLUAN / QL. */
  type?: string
  subType?: string
}

export type VosEventKind = 'fault' | 'faultEnd' | 'operation' | 'hardware'

/** One node of the VOS event trace (Statistical Report → Event Trace). */
export interface VosEvent {
  id: string
  kind: VosEventKind
  /** Epoch ms. */
  time: number
  /** Fault description, operation details (sometimes JSON) or the hardware action. */
  content: string
  /** Fault code, operation name or hardware action key (e.g. edgeTouched). */
  behavior: string
  robotCode?: string
  robotIp: string
  robotType?: string
  robotSubType?: string
  operator?: string
  result?: string
  /** Position in mm (faults). */
  x?: string
  y?: string
  duration?: string
  /** Repeats of the same operation merged into this node. */
  count: number
}

export interface VosEventQuery {
  /** Location whose VOS to ask; default the active one. */
  locationId?: string
  /** Epoch ms. */
  from: number
  to: number
  /** Robot IPs; [] = all robots. */
  ips: string[]
  source?: 'FAULT' | 'OPERATION' | 'HARDWARE'
  /** Fault code / operation / hardware action text, as VOS's filter box. */
  behavior?: string
  page: number
}

export interface VosEventPage {
  events: VosEvent[]
  page: number
  pageSize: number
  /** Events matching the filters, all pages. */
  total: number
  /** Fault / other event counts over all pages (when VOS reports them). */
  faults: number | null
  others: number | null
  /** This VOS server has no Event Trace (the page is empty). */
  missing?: VosEventTraceMissing
}

/** A VOS server older than the Event Trace, which answers its endpoints with HTTP 404. */
export interface VosEventTraceMissing {
  /** First VOS server version with the Event Trace. */
  since: string
  /** The server's own version, when it reports one. */
  serverVersion?: string
}

/** A robot for the log endpoints: its VOS number, or its IP to look the number up. */
export interface VosLogTarget {
  no?: string | number
  ip?: string
  /** Location whose VOS to ask; default the active one. */
  locationId?: string
}

/** The log modules a robot offers (/faas/log/getLogModules), grouped as VOS shows them. */
export interface VosLogModules {
  /** The robot's VOS number the modules were read for. */
  no: string | number
  groups: {
    /** Program logs, Robot basic info, System logs (or Other). */
    label: string
    items: { value: string; label: string; image: boolean }[]
  }[]
}

/** Download the robot's own logs around a time (Robot Logs → Download). */
export interface VosRobotLogRequest extends VosLogTarget {
  /** Robot code or IP, for the file name. */
  label: string
  /** Wall time "YYYY-MM-DD HH:mm:ss" the range is centered on. */
  at: string
  /** Minutes before and after `at` (1–15). */
  minutes: number
  /** Module values from VosLogModules. */
  modules: string[]
  /** Progress events ('vos:download', 'vos:robotLogs') carry this key. */
  key: string
  /** Once downloaded: extract it into the library and start this analysis on the dump inside. */
  analyze?: AutoAnalysis
}

/** An analysis started on downloaded robot logs as soon as they are in the library. */
export interface AutoAnalysis {
  /** A placeholder until the agent's report heading replaces it. */
  title: string
  /** The message to the agent. */
  prompt: string
  agent: AgentKind
  /** Target language for report.md ('' = auto; undefined = use Settings.reportLanguage). */
  reportLanguage?: string
}

/** What happens after the bytes arrive, for a download with `analyze`. */
export type RobotLogStage = 'extracting' | 'analyzing'

export interface VosRobotLogResult extends VosDownload {
  /** The dump extracted from the download (with `analyze`). */
  dumpId?: string
  analysisId?: string
  /** The download worked, but extracting it or starting the analysis did not. */
  analyzeError?: string
}

export interface VosErrorLogRequest {
  robot: VosRobot
  fault: VosFault
  /** Location whose VOS to ask; default the active one. */
  locationId?: string
}

export interface VosDownload {
  file: string
  bytes: number
}

/** Cached VOS error history for one dump (data/vos-errors/<dumpId>.json). */
export interface VosErrors {
  dumpId: string
  /** Location whose VOS this came from (missing on caches fetched before multi-location). */
  locationId?: string
  fetchedAt: string
  /** VIN entered by hand; otherwise the robot is matched by IP, then robot code. */
  vinOverride?: string
  robot: VosRobot | null
  /** Errors from (collection − hours − 24 h) to (collection + 24 h), newest first. */
  faults: VosFault[]
  /** Total rows VOS reported for this robot. */
  total?: number
  /** Stopped paging before reaching the start of the range. */
  truncated?: boolean
  error?: string
}

export interface VosStatus {
  configured: boolean
  hasPassword: boolean
}

export interface VosConnectionInput {
  /** Location whose saved password to use when `password` is empty ('' for a new one). */
  locationId: string
  server: string
  protocol: 'https' | 'http'
  user: string
  /** Empty = use the saved password. */
  password: string
  fingerprint: string
}

export interface VosCertInfo {
  fingerprint: string
  subject: string
  issuer: string
  validTo: string
  /** A different certificate was trusted before. */
  changed: boolean
}

export type VosTestResult =
  { ok: true; message: string } | { ok: false; message: string; untrustedCert?: VosCertInfo }

export interface DumpRobotInfo {
  robotCode?: string
  robotTypeName?: string
  robotType?: string
  robotTypeCode?: string
  agvModel?: string
  /** The time zone set on the robot (params-v9.json pts_info.timeZone), e.g. "UTC-5:00". */
  timeZone?: string
}

export type DumpSource = 'library' | 'linked'

/**
 * Where a dump's IP was found: its folder name (or one above it), the logs folder inside it, the
 * default route's interface in ifconfig.log, or the robotNo in nav_client's pm2 agent logs.
 */
export type DumpIpSource = 'name' | 'logsFolder' | 'ifconfig' | 'pm2'

export interface Dump {
  id: string
  /** Folder name, e.g. 172.25.40.133_261122112400 */
  name: string
  /** Dump root: the folder holding params-v9.json (or the module folders). */
  path: string
  ip?: string
  ipSource?: DumpIpSource
  /**
   * When the robot collected the logs, on the robot's clock (ISO without zone): from the inner logs
   * folder (<ip>_<yymmddhhmmss>, named by the robot), else from the dump folder's name.
   */
  collectedAt?: string
  /**
   * The time in the dump folder's name when an inner logs folder has a different one: the time
   * asked for when the logs were downloaded from VOS, on the downloading computer's clock.
   */
  requestedAt?: string
  /**
   * The robot clock's offset from UTC in minutes (e.g. -420 for UTC-7), from log lines that print
   * it (nav_client pm2 agent, qdevice logs). Missing when the dump has none.
   */
  utcOffsetMin?: number
  /** Version of the dump-info reader that filled these fields; older entries are read again. */
  infoVersion?: number
  source: DumpSource
  /** Root folder this dump was found under. */
  sourceRoot: string
  archivePath?: string
  robot: DumpRobotInfo
  versions: Record<string, string>
  modules: string[]
  detectedTypeId: string | null
  overrideTypeId: string | null
  /** The location the robot is at: the one it was added for, or whose library folder holds it. */
  locationId: string
  addedAt: string
  notes: string
  infoMtime: number
  /** Photos and videos in its media folder (src/shared/media.ts), counted at each scan and change. */
  mediaCount?: number
}

export type RuleField =
  'robot_type_name' | 'robot_type' | 'robot_type_code' | 'robot_code' | 'agv_model' | 'path'

export const RULE_FIELDS: { value: RuleField; label: string }[] = [
  { value: 'robot_type_name', label: 'robot_type_name (e.g. M5)' },
  { value: 'robot_type', label: 'robot_type (e.g. QINGLUAN)' },
  { value: 'robot_type_code', label: 'robot_type_code (e.g. M5F-XBDQSCX-82)' },
  { value: 'robot_code', label: 'robot_code' },
  { value: 'agv_model', label: 'adapted_agv_model (e.g. CARRIER)' },
  { value: 'path', label: 'dump folder path' }
]

export interface DetectionRule {
  field: RuleField
  /** Case-insensitive regular expression. */
  pattern: string
}

export interface RobotType {
  id: string
  name: string
  vendor: string
  description: string
  color: string
  /** Matches when ANY rule matches. */
  rules: DetectionRule[]
  /** Site/robot knowledge appended to the agent's system prompt. */
  notes: string
}

/** Which skill an analysis ran with, so its suggested skill updates can be matched to it. */
export interface SkillVersion {
  /** `metadata.version` from SKILL.md's frontmatter, bumped by hand; '' when there is none. */
  version: string
  /** First 8 hex digits of a hash of every skill file: changes with any edit, even without a bump. */
  fingerprint: string
}

/** e.g. `1.2.0 (3f2a9c1e)`, or `unversioned (3f2a9c1e)`. */
export function skillVersionLabel(v: SkillVersion): string {
  return `${v.version || 'unversioned'} (${v.fingerprint})`
}

export interface SkillInfo extends SkillVersion {
  id: string
  name: string
  description: string
  path: string
  fileCount: number
  warnings: string[]
}

export interface SkillFile {
  /** Relative path with forward slashes. */
  path: string
  isDir: boolean
  size: number
}

export interface SkillFileContent {
  content: string
  binary: boolean
  tooLarge: boolean
  size: number
}

/** A script in the skill's scripts/ folder, described from its module docstring. */
export interface SkillScript {
  /** Path inside the skill, e.g. scripts/window.py. */
  path: string
  /** First paragraph of the docstring. */
  summary: string
  /** Usage lines from the docstring ("python -I window.py <dump> ..."). */
  usage: string[]
  lines: number
  /** Imported by the other scripts rather than run (no `if __name__ == "__main__"`). */
  module: boolean
  /** Uncommitted change when the skill folder (or a parent) is a git repository: "modified" or "new". */
  git?: 'modified' | 'new'
}

/** Result of running a skill script from the Skill page. */
export interface SkillScriptRun {
  command: string
  code: number | null
  stdout: string
  stderr: string
  ms: number
  timedOut: boolean
}

export interface Job {
  id: string
  kind: 'extract' | 'copy' | 'scan' | 'vos' | 'export'
  label: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  error?: string
  startedAt: string
  finishedAt?: string
  /** 0–1, for jobs that report how far they are (exports, robot log downloads). */
  progress?: number
  /** What a running job is doing now ("12.3 MB of 40.1 MB", "Extracting…"). */
  detail?: string
  /** True while the job can be stopped with cancelJob. */
  cancellable?: boolean
  /** The file a finished job made (an exported archive) or moved (an archive put in the backup folder). */
  outputPath?: string
}

export type AnalysisStatus = 'running' | 'done' | 'error' | 'stopped'

export interface AnalysisMeta {
  id: string
  title: string
  /**
   * The title is a placeholder (the question's name, e.g. "Root cause"), not one the user typed:
   * after each turn the report's first `# ` heading, which the agent writes to name the incident,
   * replaces it. Renaming the analysis clears it.
   */
  titleAuto?: boolean
  dumpId: string
  dumpName: string
  dumpPath: string
  /** The dump's location when the analysis started (missing on older analyses). */
  locationId?: string
  robotTypeId: string | null
  robotTypeName: string
  /**
   * The agent its turns run on: the one it started with, until the user continued it with the
   * other. Missing on analyses created before agy support: Claude Code.
   */
  agent?: AgentKind
  model: string
  effort: string
  /** Target language report.md was generated in (code from REPORT_LANGUAGES or custom name); omitted when auto. */
  reportLanguage?: string
  /** The skill snapshot copied into the workspace (missing on older analyses or without a skill). */
  skillVersion?: SkillVersion
  /** Claude Code session id or agy conversation id, for follow-ups. */
  sessionId?: string
  status: AnalysisStatus
  createdAt: string
  updatedAt: string
  /** Reported by Claude Code only; agy does not report a cost. */
  costUsd: number
  turns: number
  durationMs: number
  workspace: string
  hasReport: boolean
  error?: string
  /** The `error` is a usage limit or quota the agent ran out of (cleared with it on the next turn). */
  limit?: AgentLimit
  /**
   * agy's Orchestrator roles for this analysis alone, over Settings' (same names as
   * Settings.agyPlanner/agyExecutor). Set when the user continued it with roles of their choice,
   * or on Gemini models after agy's quota for its other models ran out.
   */
  agyPlanner?: string
  agyExecutor?: string
  /** What the agent concluded, as it recorded it with the record_findings tool (latest call). */
  findings?: AnalysisFindings
}

/**
 * The agent and model an analysis goes on with when the user continues it. The same agent goes on
 * in the same session; the other one starts a new session that reads what happened so far.
 */
export interface ContinueChoice {
  agent: AgentKind
  /** As AnalysisMeta.model; empty for the agent's model in Settings. */
  model: string
  effort: string
  /** agy Orchestrator roles, as Settings.agyPlanner/agyExecutor; empty for Settings'. */
  agyPlanner?: string
  agyExecutor?: string
}

/** A usage limit or quota an agent stopped on. */
export interface AgentLimit {
  /** When it lifts (ISO), if the agent said. */
  resetsAt?: string
  /** agy's quota for its non-Gemini ("third-party") models: Gemini models still have their own. */
  thirdParty?: boolean
}

/** Which fault family a finding belongs to: the skill's playbooks, plus network and other. */
export const FINDING_CATEGORIES = [
  'localization',
  'obstacle',
  'safety_edge',
  'upper_structure_action',
  'workbin_sensors',
  'camera_vision',
  'motor_driver_power',
  'trajectory_tracking',
  'silent_stall',
  'network',
  'other'
] as const

export type FindingCategory = (typeof FINDING_CATEGORIES)[number]

export type FindingConfidence = 'high' | 'medium' | 'low'

/** An analysis' conclusion in fields, recorded by the agent (the MCP tool record_findings). */
export interface AnalysisFindings {
  /** Fault codes involved, the primary one first. Empty for a stall with no code. */
  codes: string[]
  /** When the incident happened, on the robot's clock ("YYYY-MM-DD HH:mm:ss"). */
  at?: string
  /** The root cause in a sentence. */
  cause: string
  category: FindingCategory
  confidence: FindingConfidence
  /** Where the robot was: map position in mm, and the floor QR code / point when known. */
  position?: { x: number; y: number }
  qr?: string
  /** What to check or fix on site. */
  checks: string[]
  recordedAt: string
}

export type SkillSuggestionStatus = 'open' | 'done' | 'dismissed'

/** One analysis that proposed (or ran into) a skill suggestion. */
export interface SkillSuggestionSighting {
  analysisId: string
  /** The analysis' title when it was recorded (it may be deleted later). */
  analysisTitle: string
  /** The skill version that analysis ran with. */
  skillVersion?: SkillVersion
  /** Why, in this analysis: what went wrong or what was missing. */
  why: string
  at: string
}

/**
 * A change to the diagnosis skill an agent proposed (the MCP tool suggest_skill_update), kept in
 * data/skill-suggestions.json for the Skill page. Analyses that run into the same problem add a
 * sighting rather than a new suggestion.
 */
export interface SkillSuggestion {
  id: string
  /** Path inside the skill, e.g. scripts/report.py or references/playbook_obstacle.md. */
  file: string
  title: string
  /** The proposed change: new text, code or a description. */
  change: string
  confidence: FindingConfidence
  /** How to verify the change, e.g. a selftest.py check. */
  check?: string
  status: SkillSuggestionStatus
  createdAt: string
  updatedAt: string
  /** First is the analysis that proposed it. */
  sightings: SkillSuggestionSighting[]
}

/**
 * A suggestion as Markdown, for an agent that decides on it and makes the change. The sighting
 * from `currentAnalysisId` reads "This analysis".
 */
export function skillSuggestionMarkdown(
  s: SkillSuggestion,
  heading = `## ${s.title}`,
  currentAnalysisId?: string
): string {
  return [
    heading,
    '',
    `File: \`${s.file}\` · confidence: ${s.confidence}`,
    '',
    '### Why',
    ...s.sightings.map(
      (x) =>
        `- ${x.analysisId === currentAnalysisId ? 'This analysis' : x.analysisTitle}${x.skillVersion ? ` (skill ${skillVersionLabel(x.skillVersion)})` : ''}: ${x.why}`
    ),
    '',
    '### Change',
    s.change,
    ...(s.check ? ['', '### Check', s.check] : [])
  ].join('\n')
}

/** The skill suggestions one analysis filed or ran into, as one Markdown document; null if none. */
export function analysisSkillSuggestionsMarkdown(
  meta: Pick<AnalysisMeta, 'id' | 'title' | 'dumpName' | 'skillVersion'>,
  suggestions: SkillSuggestion[]
): string | null {
  const mine = suggestions.filter((s) => s.sightings.some((x) => x.analysisId === meta.id))
  if (!mine.length) return null
  return (
    [
      `# Skill suggestions: ${meta.title}`,
      '',
      `Proposed changes to the ${SKILL_ID} skill from the analysis of \`${meta.dumpName}\`${meta.skillVersion ? `, which ran with skill ${skillVersionLabel(meta.skillVersion)}` : ''}.`,
      ...mine.map((s, i) => `\n${skillSuggestionMarkdown(s, `## ${i + 1}. ${s.title}`, meta.id)}`)
    ].join('\n') + '\n'
  )
}

/** A language a report can be written in or translated into. */
export interface ReportLanguage {
  /** File-name safe id: letters, digits and dashes (e.g. zh-CN; x-… for a language typed in). */
  code: string
  /** Shown in the app, in the language itself. */
  label: string
  /** English name, as told to the agent. */
  name: string
}

export const REPORT_LANGUAGES: ReportLanguage[] = [
  { code: 'zh-CN', label: '简体中文', name: 'Simplified Chinese' },
  { code: 'zh-TW', label: '繁體中文', name: 'Traditional Chinese' },
  { code: 'en', label: 'English', name: 'English' },
  { code: 'ja', label: '日本語', name: 'Japanese' },
  { code: 'ko', label: '한국어', name: 'Korean' },
  { code: 'es', label: 'Español', name: 'Spanish' },
  { code: 'pt', label: 'Português', name: 'Portuguese' },
  { code: 'fr', label: 'Français', name: 'French' },
  { code: 'de', label: 'Deutsch', name: 'German' },
  { code: 'it', label: 'Italiano', name: 'Italian' },
  { code: 'ru', label: 'Русский', name: 'Russian' },
  { code: 'vi', label: 'Tiếng Việt', name: 'Vietnamese' },
  { code: 'th', label: 'ไทย', name: 'Thai' },
  { code: 'id', label: 'Bahasa Indonesia', name: 'Indonesian' }
]

/** A file-name safe code for a language typed in by hand. */
export function customLanguageCode(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
  if (slug) return `x-${slug}`
  let h = 5381
  for (const ch of name) h = ((h * 33) ^ ch.codePointAt(0)!) >>> 0
  return `x-${h.toString(36)}`
}

/**
 * Normalizes a stored report language value: '' for auto, the preset code when it matches a
 * built-in language (by code, English name, or native label), or the trimmed custom name.
 */
export function normalizeReportLanguage(value: string | undefined): string {
  const v = value?.trim() ?? ''
  if (!v) return ''
  const lower = v.toLowerCase()
  const preset = REPORT_LANGUAGES.find(
    (l) => l.code.toLowerCase() === lower || l.name.toLowerCase() === lower || l.label === v
  )
  return preset ? preset.code : v
}

/** Resolves a stored report language value into a ReportLanguage, or null when unset (auto). */
export function resolveReportLanguage(value: string | undefined): ReportLanguage | null {
  const v = normalizeReportLanguage(value)
  if (!v) return null
  const preset = REPORT_LANGUAGES.find((l) => l.code === v)
  if (preset) return preset
  return { code: customLanguageCode(v), label: v, name: v }
}

/** Formats a language for pickers: "简体中文 · Simplified Chinese", or "English" when identical. */
export function reportLanguageOptionText(l: ReportLanguage): string {
  return l.label === l.name ? l.label : `${l.label} · ${l.name}`
}

/** A saved translation of an analysis' report.md (analyses/<id>/translations/<code>.md). */
export interface ReportTranslation extends ReportLanguage {
  translatedAt: string
  /** report.md changed after this translation was made. */
  stale: boolean
}

export interface ReportTranslations {
  items: ReportTranslation[]
  /** The translation in progress, with the text received so far. */
  running: (ReportLanguage & { text: string }) | null
}

/** 'analysis:translation' payload (sent with the analysis id). */
export interface TranslationEvent {
  lang: string
  started?: boolean
  /** The whole text received so far (throttled). */
  text?: string
  done?: boolean
  /** Failed or cancelled. */
  error?: string
}

export interface NewAnalysisInput {
  dumpId: string
  title: string
  /** `title` is the app's placeholder: the agent's report heading replaces it (AnalysisMeta.titleAuto). */
  titleAuto?: boolean
  prompt: string
  agent: AgentKind
  model: string
  effort: string
  /** Target language for report.md ('' = auto; undefined = use Settings.reportLanguage). */
  reportLanguage?: string
}

/** A model an agent offers, its effort levels, and an agent's version, sign-in and plan usage. */
export type { AgentModel, AgentStatus, UsageWindow } from '@dawnlit/agent-harness/models'

/**
 * Raw stream-json event from `claude -p --output-format stream-json`, or an app event.
 * agy events are converted to the same shapes (see src/main/agy.ts).
 */
export type AnalysisEvent =
  /**
   * `continued`: sent by the app when the user continued a stopped analysis; `with`: the agent and
   * model it went on with, when the user chose them; `handoff`: in a new session of another agent.
   */
  | {
      type: 'app_user'
      text: string
      ts: string
      continued?: boolean
      with?: string
      handoff?: boolean
    }
  | { type: 'app_error'; text: string; ts: string }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | { type: string; [key: string]: any }

export interface LibraryState {
  dumps: Dump[]
  hiddenCount: number
  scanning: boolean
}

// ---------------------------------------------------------------- Quicktron Picks

export interface PicksInventory {
  ok?: boolean
  rows: number
  shelf: number
  bin: number
  shelf_only: number
  bin_only: number
  both: number
}

export interface PicksWorkRow {
  cat: string
  orders: number
  open_orders: number
  waiting: number
  working: number
  complete: number
  short: number
  rollback: number
}

export interface PicksWork {
  ok: boolean
  rows: PicksWorkRow[]
}

export interface PicksCountSrc {
  /** 'r4' or 'quicktron' from the dashboard server; 'central' when counted from Central Control. */
  src: string
  r4?: number
  since?: number
  checked?: string
  qt?: number
}

export interface PicksShift {
  ended: boolean
  auto?: boolean
  at?: string
  every?: number
  idle?: number
  check_from?: string
}

export interface PicksQtDay {
  shelf: number[]
  bin: number[]
}

/**
 * Payload served by the Quicktron Picks server (/data.json), or built from Central Control in the
 * same shape (see src/main/central.ts).
 */
export interface PicksData {
  today: string
  now_hour: number
  generated: string
  generated_iso: string
  reload_minutes: number
  stale_minutes: number
  season: string
  avg_days: number
  inv: PicksInventory
  daily: [string, number][]
  hourly: Record<string, number[]>
  qt: Record<string, PicksQtDay>
  work?: PicksWork
  sleep_fx?: string
  count_src?: PicksCountSrc
  shift?: PicksShift
  page_version?: string
  build_id?: string
  /** The location's days off (0 = Sunday), added by the app; DEFAULT_PICKS_DAYS_OFF when missing. */
  off_days?: number[]
}

export interface PicksResult {
  configured: boolean
  source: PicksSource
  server: string
  data: PicksData | null
  fetchedAt: string | null
  /** True when `data` came from the local cache because the live server could not be reached. */
  cached: boolean
  error?: string
}

export interface PicksTestResult {
  ok: boolean
  message: string
}

// ---------------------------------------------------------------- WES reports (MySQL)

export interface WesDbStatus {
  configured: boolean
  hasPassword: boolean
}

export interface WesDbConnectionInput {
  /** Location whose saved password to use when `password` is empty ('' for a new one). */
  locationId: string
  server: string
  user: string
  /** Empty = use the saved password. */
  password: string
}

export interface WesDbTestResult {
  ok: boolean
  message: string
}

/** The WES reports: totals per day, and per station per day. */
export type WesReportKind = 'daily' | 'stations'

/** A WES report over whole days, `from` to `to` (YYYY-MM-DD, both included). */
export interface WesReportQuery {
  locationId?: string
  kind: WesReportKind
  from: string
  to: string
}

/** One day of the daily report: picking orders done that day and pieces picked. */
export interface WesDailyRow {
  date: string
  /** picking_order rows with done_date that day (order_cnt). */
  orders: number
  /** Sum of picking_order_fulfill_detail.quantity created that day (total_quantity). */
  qty: number | null
}

/** One station on one day (the station report; the SQL column each comes from in brackets). */
export interface WesStationRow {
  date: string
  station: string
  /** Distinct DONE picking orders with a pick at the station that day (compelted_orders). */
  orders: number
  /** Order lines picked, a fraction for a line picked in part (completed_lines). */
  lines: number
  /** Pieces picked (completed_qty). */
  qty: number
  /** PICKING_ONLINE_G2P station entries (entry_times). */
  entries: number | null
  /** M5B_entry_times: as the script stands, every entry, so the same as `entries`. */
  m5bEntries: number | null
  /** Average seconds from an M5 robot's entry to its picking job's last update (m5_平均实操时间). */
  m5AvgSec: number | null
  /** Hours operators were logged in at the station, finished logins only (total_online_hour). */
  onlineHours: number | null
  /** lines ÷ entries (行命中率). */
  lineHitRate: number | null
  /** qty ÷ entries (件命中率). */
  pieceHitRate: number | null
}

export type WesReport =
  { kind: 'daily'; rows: WesDailyRow[] } | { kind: 'stations'; rows: WesStationRow[] }

export type WesReportResult = WesReport & {
  locationId: string
  from: string
  to: string
  /** When the database answered, and how long the query took. */
  ranAt: string
  ms: number
}

// ---------------------------------------------------------------- Tools: robot time zones

/**
 * One robot in a time zone check (Tools → Robot time zones). waiting: in the queue; checking: being
 * asked; done: read through VOS; failed: VOS or the robot gave no answer; offline: not asked, as VOS
 * lists it offline or under repair; cancelled: the check was stopped before its turn; unchecked: not
 * asked, as only some robots were checked and it never was.
 */
export type RobotClockState =
  'waiting' | 'checking' | 'done' | 'failed' | 'offline' | 'cancelled' | 'unchecked'

export interface RobotClockResult {
  ip?: string
  code?: string
  vin?: string
  /** VOS's robot number, which its log download takes. */
  no?: string | number
  /** VOS status: 0 offline, 1 online, 2 under repair. */
  status?: number
  state: RobotClockState
  /** The time zone set on the robot (params-v9.json pts_info.timeZone), e.g. "UTC-5:00". */
  timeZone?: string
  /** The UTC offset the robot's clock showed, in minutes: from the time it named its logs with. */
  clockOffsetMin?: number
  /** The robot's clock when it packed its logs, "YYYY-MM-DD HH:mm:ss". */
  robotTime?: string
  /** When the robot was asked, or its dump collected (epoch ms). */
  checkedAt?: number
  /** Where the values come from: this check, or (robot not reached) its latest dump in the library. */
  source?: 'vos' | 'dump'
  /** With source 'dump': that dump's folder name. */
  dumpName?: string
  error?: string
}

/** A time zone check of every robot VOS lists at a location. */
export interface TimeZoneReport {
  locationId: string
  startedAt: number
  finishedAt?: number
  running: boolean
  robots: RobotClockResult[]
}

/** Where the app's own update stands (Settings → Updates; 'update:changed' reports changes). */
export interface UpdateStatus {
  /** This copy's version. */
  version: string
  /**
   * off: this copy does not update itself (see detail). current: no newer release. ready: the new
   * version is downloaded and installs when the app closes, or now with installUpdate.
   */
  state: 'off' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'error'
  /** off: why. error: what went wrong. */
  detail?: string
  /** downloading, ready: the version on its way. */
  newVersion?: string
  /** downloading: 0–100. */
  percent?: number
  /** When the last check finished (ISO). */
  checkedAt?: string
}
