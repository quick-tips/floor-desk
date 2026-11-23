// Types shared by the main process, preload and renderer.

/** Agent CLI that runs an analysis: Claude Code (`claude`) or the Antigravity CLI (`agy`). */
export type AgentKind = 'claude' | 'agy'

export const AGENT_LABELS: Record<AgentKind, string> = {
  claude: 'Claude Code',
  agy: 'Antigravity (agy)'
}

export interface Settings {
  /** Agent CLI preselected for new analyses. */
  agent: AgentKind
  /** Absolute path to the Claude Code CLI executable. */
  claudePath: string
  /** Model alias or full id passed to --model. Empty = Claude Code's own default. */
  model: string
  /** Effort level passed to --effort. Empty = default. */
  effort: string
  /** Tools the agent may use without asking (headless runs use --permission-mode dontAsk). */
  allowedTools: string[]
  /** Extra instructions appended to every analysis' system prompt. */
  extraInstructions: string
  /** Folder for dumps copied or extracted by the app. */
  libraryDir: string
  /** Folders indexed in place and watched for new dumps. */
  watchFolders: string[]
  /** Copy folders added via drag & drop / browse into the library (otherwise index them in place). */
  copyOnImport: boolean
  /** Extract archives found in watched folders that have no extracted sibling folder. */
  autoExtractWatched: boolean
  /** Optional --max-budget-usd per turn. */
  maxBudgetUsd: number | null
  /** Absolute path to the Antigravity CLI (agy) executable. */
  agyPath: string
  /** Model id passed to agy --model (see `agy models`). Empty = agy's configured model. */
  agyModel: string
  /** Effort level passed to agy --effort. Empty = default. */
  agyEffort: string
  /** agy permission rules the agent may use without asking, e.g. command(*). */
  agyAllow: string[]
  /** agy permission rules that are always refused, e.g. read_url(*). Writing into the dump is always denied. */
  agyDeny: string[]
  /** VOS (Vehicle Operation Suit) server as host:port, e.g. 192.168.54.162:11015. Empty = not used. */
  vosServer: string
  vosProtocol: 'https' | 'http'
  vosUser: string
  /** Fingerprint ("sha256/…") of a self-signed VOS server certificate the user chose to trust. */
  vosCertFingerprint: string
  /** Fetch VOS error history automatically for newly found dumps. */
  vosAutoFetch: boolean
  /** Hours of error history before the collection time that count as "around the collection". */
  vosHoursBefore: number
}

/** A robot as listed by VOS (/faas/sys/getRobotsInfo). */
export interface VosRobot {
  vin: string
  code?: string
  ip?: string
  type?: string
}

/** One row of the VOS "Error History" (/faas/faultReport/page). */
export interface VosFault {
  code: string
  desc: string
  level: string
  /** 1 = active (warning), 0 = cleared, null = unknown. */
  state: number | null
  /** Wall-clock time as VOS shows it: "YYYY-MM-DD HH:mm:ss(.SSS)". */
  startTime: string | null
  endTime: string | null
  duration: string
  x?: string
  y?: string
}

/** Cached VOS error history for one dump (data/vos-errors/<dumpId>.json). */
export interface VosErrors {
  dumpId: string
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
}

export type DumpSource = 'watched' | 'library' | 'linked'

export interface Dump {
  id: string
  /** Folder name, e.g. 172.25.40.133_261122112400 */
  name: string
  /** Dump root: the folder holding params-v9.json (or the module folders). */
  path: string
  ip?: string
  /** Collection time from the folder name, robot-local, ISO without zone. */
  collectedAt?: string
  source: DumpSource
  /** Root folder this dump was found under. */
  sourceRoot: string
  archivePath?: string
  robot: DumpRobotInfo
  versions: Record<string, string>
  modules: string[]
  detectedTypeId: string | null
  overrideTypeId: string | null
  addedAt: string
  notes: string
  infoMtime: number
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
  /** Skill ids (folder names in the skills library) given to the agent. */
  skills: string[]
  /** Site/robot knowledge appended to the agent's system prompt. */
  notes: string
}

export interface SkillSummary {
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

export interface ClaudeSkillCandidate {
  id: string
  path: string
  name: string
  description: string
  existsInLibrary: boolean
}

export interface Job {
  id: string
  kind: 'extract' | 'copy' | 'scan' | 'vos'
  label: string
  status: 'running' | 'done' | 'error'
  error?: string
  startedAt: string
  finishedAt?: string
}

export type AnalysisStatus = 'running' | 'done' | 'error' | 'stopped'

export interface AnalysisMeta {
  id: string
  title: string
  dumpId: string
  dumpName: string
  dumpPath: string
  robotTypeId: string | null
  robotTypeName: string
  skills: string[]
  /** Missing on analyses created before agy support: Claude Code. */
  agent?: AgentKind
  model: string
  effort: string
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
}

export interface NewAnalysisInput {
  dumpId: string
  title: string
  prompt: string
  skills: string[]
  agent: AgentKind
  model: string
  effort: string
}

/** A model offered by `agy models`. */
export interface AgentModel {
  id: string
  label: string
}

/**
 * Raw stream-json event from `claude -p --output-format stream-json`, or an app event.
 * agy events are converted to the same shapes (see src/main/agy.ts).
 */
export type AnalysisEvent =
  | { type: 'app_user'; text: string; ts: string }
  | { type: 'app_error'; text: string; ts: string }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | { type: string; [key: string]: any }

export interface LibraryState {
  dumps: Dump[]
  hiddenCount: number
  scanning: boolean
}
