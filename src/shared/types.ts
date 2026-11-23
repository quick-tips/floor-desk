// Types shared by the main process, preload and renderer.

export interface Settings {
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
}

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
  /** Sub-folder inside the watched/library folder (e.g. "M5"), '' at top level. */
  group: string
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
  kind: 'extract' | 'copy' | 'scan'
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
  model: string
  effort: string
  sessionId?: string
  status: AnalysisStatus
  createdAt: string
  updatedAt: string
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
  model: string
  effort: string
}

/** Raw stream-json event from `claude -p --output-format stream-json`, or an app event. */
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
