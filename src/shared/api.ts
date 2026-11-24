import type {
  AgentKind,
  AgentModel,
  AnalysisEvent,
  AnalysisMeta,
  ClaudeSkillCandidate,
  Job,
  LibraryState,
  NewAnalysisInput,
  RobotType,
  Settings,
  SkillFile,
  SkillFileContent,
  SkillSummary,
  VosConnectionInput,
  VosDownload,
  VosErrorLogRequest,
  VosErrorRange,
  VosErrorRangeQuery,
  VosErrors,
  VosEventPage,
  VosEventQuery,
  VosFleetRobot,
  VosLogModules,
  VosLogTarget,
  VosRobot,
  VosRobotLogRequest,
  VosStatus,
  VosTestResult
} from "./types";

/** The API exposed to the renderer as `window.api` (see src/preload/index.ts). */
export interface RlaApi {
  platform: string

  pathForFile(file: File): string

  // settings & environment
  getSettings(): Promise<Settings>

  saveSettings(patch: Partial<Settings>): Promise<Settings>

  /** Finds the agent CLI on PATH or in its usual install folder. */
  detectCli(agent: AgentKind): Promise<string>

  /** Runs `<path> --version`. */
  testCli(path: string): Promise<{ ok: boolean; output: string }>

  /** Models from `agy models` (cached; refresh runs it again). */
  agyModels(refresh?: boolean): Promise<{ models: AgentModel[]; error?: string }>

  pickFolder(title?: string): Promise<string | null>

  pickArchives(): Promise<string[]>

  confirm(message: string, detail?: string, okLabel?: string): Promise<boolean>

  openPath(path: string): Promise<void>

  showItem(path: string): Promise<void>

  // log library
  getLibrary(): Promise<LibraryState>

  rescan(): Promise<void>

  importPaths(paths: string[]): Promise<void>

  setDumpType(dumpId: string, typeId: string | null): Promise<void>

  setDumpNotes(dumpId: string, notes: string): Promise<void>

  removeDump(dumpId: string, deleteFiles: boolean): Promise<void>

  unhideAll(): Promise<void>

  getJobs(): Promise<Job[]>

  clearFinishedJobs(): Promise<void>

  // VOS (Vehicle Operation Suit)
  vosStatus(): Promise<VosStatus>

  /** Server and user from the installed VOS app's config (never its password). */
  vosDetect(): Promise<{ server: string; protocol: 'https' | 'http'; user: string } | null>

  /** Saves the password encrypted; '' removes it. */
  vosSetPassword(password: string): Promise<void>

  vosTest(input: VosConnectionInput): Promise<VosTestResult>

  getVosErrors(dumpId: string): Promise<VosErrors | null>

  /** vin: undefined keeps the current VIN override, '' clears it. */
  fetchVosErrors(dumpId: string, vin?: string): Promise<VosErrors>

  openVosRaw(dumpId: string): Promise<void>

  /** Robots VOS lists for a search text (IP, robot code or VIN). */
  vosRobots(keyword: string): Promise<VosRobot[]>

  /** A robot's errors active in a time window, newest first. */
  vosErrorRange(query: VosErrorRangeQuery): Promise<VosErrorRange>

  /** Saves the error log VOS captured for a fault into the Downloads folder. */
  vosDownloadErrorLog(req: VosErrorLogRequest): Promise<VosDownload>

  /** Every robot VOS knows, with IP and categories. */
  vosFleetRobots(): Promise<VosFleetRobot[]>

  /** One page of the event trace (faults, VOS operations, hardware events), all robots or some. */
  vosEvents(query: VosEventQuery): Promise<VosEventPage>

  /** The event trace as an xlsx in the Downloads folder (VOS's own export). */
  vosExportEvents(query: VosEventQuery): Promise<VosDownload>

  /** The log modules a robot offers (program logs, basic info, system logs). */
  vosLogModules(target: VosLogTarget): Promise<VosLogModules>

  /** The robot's own logs ± minutes around a time, into the Downloads folder. */
  vosDownloadRobotLogs(req: VosRobotLogRequest): Promise<VosDownload>

  // robot types
  getRobotTypes(): Promise<RobotType[]>

  saveRobotType(type: RobotType): Promise<RobotType[]>

  deleteRobotType(id: string): Promise<RobotType[]>

  // skills
  listSkills(): Promise<SkillSummary[]>

  listSkillFiles(skillId: string): Promise<SkillFile[]>

  readSkillFile(skillId: string, rel: string): Promise<SkillFileContent>

  writeSkillFile(skillId: string, rel: string, content: string): Promise<void>

  createSkillPath(skillId: string, rel: string, isDir: boolean): Promise<void>

  renameSkillPath(skillId: string, from: string, to: string): Promise<void>

  deleteSkillPath(skillId: string, rel: string): Promise<void>

  createSkill(id: string, description: string): Promise<SkillSummary>

  duplicateSkill(id: string, newId: string): Promise<SkillSummary>

  deleteSkill(id: string): Promise<void>

  discoverClaudeSkills(): Promise<ClaudeSkillCandidate[]>

  importSkill(
    srcPath: string,
    overwrite: boolean
  ): Promise<{ ok: boolean; exists?: boolean; id?: string; error?: string }>

  installSkillToClaude(
    id: string,
    overwrite: boolean
  ): Promise<{ ok: boolean; exists?: boolean; path?: string }>

  exportSkill(id: string): Promise<string | null>

  revealSkill(id: string): Promise<void>

  // analyses
  listAnalyses(): Promise<AnalysisMeta[]>

  getAnalysis(id: string): Promise<{ meta: AnalysisMeta; events: AnalysisEvent[] } | null>

  createAnalysis(input: NewAnalysisInput): Promise<AnalysisMeta>

  sendFollowUp(id: string, text: string): Promise<void>

  stopAnalysis(id: string): Promise<void>

  deleteAnalysis(id: string): Promise<void>

  renameAnalysis(id: string, title: string): Promise<void>

  readReport(id: string): Promise<string | null>

  exportReport(id: string): Promise<string | null>

  openWorkspace(id: string): Promise<void>

  previewSystemPrompt(dumpId: string, skills: string[], agent: AgentKind): Promise<string>

  // events from main
  on(channel: RlaEventChannel, listener: (...args: unknown[]) => void): () => void
}

export type RlaEventChannel =
  | 'library:changed'
  | 'jobs:changed'
  | 'robotTypes:changed'
  | 'skills:changed'
  | 'analyses:changed'
  | 'analysis:event'
  | 'vos:changed'
  | 'vos:download'
