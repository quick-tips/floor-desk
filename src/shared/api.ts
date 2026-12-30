import type {
  AgentKind,
  AgentModel,
  AgentStatus,
  AnalysisEvent,
  AnalysisMeta,
  AnalysisTicket,
  ContinueChoice,
  FloorMap,
  FloorPicksInput,
  FloorPicksTestResult,
  Issue,
  IssueInput,
  IssuePatch,
  Job,
  LibraryState,
  Location,
  NewAnalysisInput,
  ReportLanguage,
  ReportTranslations,
  RobotType,
  Settings,
  SiteTicket,
  SiteTicketDetail,
  SiteTicketFile,
  SkillFile,
  SkillFileContent,
  SkillInfo,
  SkillScript,
  SkillScriptRun,
  SkillSuggestion,
  TicketInput,
  TicketRewriteInput,
  TicketSetup,
  TimeZoneReport,
  UpdateStatus,
  VosAppDetected,
  VosAppPrompt,
  VosConnectionInput,
  VosDownload,
  VosErrorLogRequest,
  VosErrorMap,
  VosErrorMapQuery,
  VosErrorRange,
  VosErrorRangeQuery,
  VosErrors,
  VosEventPage,
  VosEventQuery,
  VosFleetRobot,
  VosLogModules,
  VosLogTarget,
  VosProjectResult,
  VosRobot,
  VosRobotLogRequest,
  VosRobotLogResult,
  VosStatus,
  VosTestResult
} from "./types";
import type { PhoneLinkStatus } from "./phone";
import type { DumpMedia } from "./media";

/** The API exposed to the renderer as `window.api` (see src/preload/index.ts). */
export interface RlaApi {
  platform: 'darwin' | 'win32'
  /** The system's languages, most preferred first, as the main process reads them. */
  systemLanguages: string[]

  pathForFile(file: File): string

  // settings & environment
  getSettings(): Promise<Settings>

  saveSettings(patch: Partial<Settings>): Promise<Settings>

  // locations
  /** Switch the active location (a location id, or ALL_LOCATIONS). */
  setActiveLocation(id: string): Promise<Settings>

  /** Create (when location.id is empty) or update a location. */
  saveLocation(location: Location): Promise<{ settings: Settings; location: Location }>

  /** Delete a location (cannot delete the last remaining one). */
  deleteLocation(id: string): Promise<Settings>

  /** Where the agent CLI is found when Settings name no path: its installer's folder, else PATH. */
  agentDetect(agent: AgentKind): Promise<string | null>

  /** The agent's version, sign-in and plan usage, asked of it now. */
  agentStatus(agent: AgentKind): Promise<AgentStatus>

  /** The status the agent would have at a path typed but not saved yet; empty is the one found. */
  agentTest(agent: AgentKind, path: string): Promise<AgentStatus>

  /** The agent's models with the efforts each takes (cached for 10 minutes; refresh asks again). */
  agentModels(
    agent: AgentKind,
    refresh?: boolean
  ): Promise<{ models: AgentModel[]; error?: string }>

  pickFolder(title?: string): Promise<string | null>

  pickArchives(): Promise<string[]>

  confirm(message: string, detail?: string, okLabel?: string): Promise<boolean>

  openPath(path: string): Promise<void>

  showItem(path: string): Promise<void>

  /**
   * Where links and paths an agent wrote are on this computer (null: nowhere): file:// URLs and
   * absolute paths as they are, relative ones in the analysis' workspace, skill snapshot or dump.
   */
  resolveLinks(analysisId: string | null, targets: string[]): Promise<(string | null)[]>

  /**
   * Opens what a link or path points at with its default app, or shows it in its folder (with
   * `reveal`, and for programs and scripts, which would run); says so when it can't be found.
   */
  openLink(analysisId: string | null, target: string, reveal?: boolean): Promise<void>

  // the app's own updates (from this repository's GitHub releases)
  updateStatus(): Promise<UpdateStatus>

  /** Checks for a newer release now; one found downloads in the background. */
  checkForUpdates(): Promise<UpdateStatus>

  /** Quits, installs the downloaded version and starts it (state 'ready' only). */
  installUpdate(): Promise<void>

  // the phone link (turned on and off with Settings.phoneLink)
  phoneLinkStatus(): Promise<PhoneLinkStatus>

  /** A pairing code (for a QR code) for a new phone; the phone shows up once it calls in. */
  pairPhone(): Promise<{ deviceId: string; code: string }>

  /** Forgets a paired phone, or a pairing code nobody used. */
  forgetPhone(id: string): Promise<void>

  // log library
  getLibrary(): Promise<LibraryState>

  rescan(): Promise<void>

  importPaths(paths: string[], locationId?: string): Promise<void>

  setDumpType(dumpId: string, typeId: string | null): Promise<void>

  setDumpLocation(dumpId: string, locationId: string): Promise<void>

  setDumpNotes(dumpId: string, notes: string): Promise<void>

  removeDump(dumpId: string, deleteFiles: boolean): Promise<void>

  unhideAll(): Promise<void>

  /**
   * Asks where to save, then exports the dump folder in Settings' export format (.tar.gz or .7z) as
   * a job in the jobs list. Resolves with the archive's path once the export has started; null if
   * cancelled.
   */
  exportDump(dumpId: string): Promise<string | null>

  // a dump's photos and videos (src/shared/media.ts); 'media:changed' (dump id) when they change
  listDumpMedia(dumpId: string): Promise<DumpMedia[]>

  /** Copies photos and videos into the dump; without `paths`, asks which in a file dialog. */
  addDumpMedia(dumpId: string, paths?: string[]): Promise<{ added: number; skipped: string[] }>

  /** Moves one of the dump's photos or videos to the Recycle Bin (the Trash on macOS). */
  removeDumpMedia(dumpId: string, name: string): Promise<void>

  /** Opens the dump's media folder in Explorer / Finder. */
  openDumpMediaFolder(dumpId: string): Promise<void>

  getJobs(): Promise<Job[]>

  clearFinishedJobs(): Promise<void>

  /** Stops a running job that can be cancelled (an export). */
  cancelJob(id: string): Promise<void>

  // VOS (Vehicle Operation Suit)
  vosStatus(locationId?: string): Promise<VosStatus>

  /**
   * Server and user from the installed VOS app's config (never its password), with the project
   * that server answers with.
   */
  vosDetect(): Promise<VosAppDetected | null>

  /**
   * The project of a VOS server (its code tells the sites apart; its name is the location's). With
   * the id of a location whose saved server it is, the location is kept in step with it.
   */
  vosProject(
    server: string,
    protocol: 'https' | 'http',
    locationId?: string
  ): Promise<VosProjectResult>

  /**
   * Whether the installed VOS app saved a password for this server and user, which logins use when
   * the location has none of its own.
   */
  vosAppHasPassword(server: string, user: string): Promise<boolean>

  /**
   * What to offer since the installed VOS app signed in to another VOS server (add a location for
   * it, or switch to the one that has it), or null.
   */
  vosAppPrompt(): Promise<VosAppPrompt | null>

  /** Hides that offer until the VOS app signs in to another server. */
  dismissVosAppPrompt(): Promise<void>

  /** Adds the new site the VOS app is at (the "New VOS site" offer) as a location and switches to it. */
  addVosAppLocation(): Promise<Location>

  /** Saves a location's password encrypted; '' removes it. */
  vosSetPassword(locationId: string, password: string): Promise<void>

  vosTest(input: VosConnectionInput): Promise<VosTestResult>

  // FloorPicks (the way to the robot system's own history)
  /** Whether a password is saved for a location's FloorPicks. */
  floorPicksHasPassword(locationId: string): Promise<boolean>

  /** Saves it encrypted; '' removes it. */
  floorPicksSetPassword(locationId: string, password: string): Promise<void>

  /** Checks an address and login without saving them. */
  floorPicksTest(input: FloorPicksInput): Promise<FloorPicksTestResult>

  getVosErrors(dumpId: string): Promise<VosErrors | null>

  /** vin: undefined keeps the current VIN override, '' clears it. */
  fetchVosErrors(dumpId: string, vin?: string): Promise<VosErrors>

  openVosRaw(dumpId: string): Promise<void>

  /** Robots VOS lists for a search text (IP, robot code or VIN). */
  vosRobots(keyword: string, locationId?: string): Promise<VosRobot[]>

  /** A robot's errors active in a time window, newest first. */
  vosErrorRange(query: VosErrorRangeQuery): Promise<VosErrorRange>

  /** Saves the error log VOS captured for a fault into the Downloads folder. */
  vosDownloadErrorLog(req: VosErrorLogRequest): Promise<VosDownload>

  /** Every robot VOS knows, with IP and categories. */
  vosFleetRobots(locationId?: string): Promise<VosFleetRobot[]>

  /**
   * Every robot's errors that started in a time window, for the error map; 'vos:errorMapProgress'
   * (location id, robots read, all of them) reports progress. Null when a newer call for the same
   * location took over.
   */
  vosErrorMap(query: VosErrorMapQuery): Promise<VosErrorMap | null>

  /** The location's floor map as last read from one of its robots; null when it never was. */
  vosFloorMap(locationId: string): Promise<FloorMap | null>

  /**
   * Reads the floor map from a robot again. `ip`: from that robot, now and the next times; '' from
   * whichever online robot answers first; undefined as the last time.
   */
  vosReadFloorMap(locationId: string, ip?: string): Promise<FloorMap>

  /** One page of the event trace (faults, VOS operations, hardware events), all robots or some. */
  vosEvents(query: VosEventQuery): Promise<VosEventPage>

  /** The event trace as an xlsx in the Downloads folder (VOS's own export). */
  vosExportEvents(query: VosEventQuery): Promise<VosDownload>

  /** The log modules a robot offers (program logs, basic info, system logs). */
  vosLogModules(target: VosLogTarget): Promise<VosLogModules>

  /**
   * The robot's own logs ± minutes around a time, into the Downloads folder. With `analyze`, also
   * extracts them into the library and starts that analysis on the dump ('vos:robotLogs' events
   * report the stages).
   */
  vosDownloadRobotLogs(req: VosRobotLogRequest): Promise<VosRobotLogResult>

  // Tools: robot time zones
  /** The location's time zone check: the one running, else the last one (null: never run). */
  timeZoneReport(locationId: string): Promise<TimeZoneReport | null>

  /**
   * Starts checking every robot VOS lists at the location (or only `ips`, keeping the others' last
   * results); 'timeZones:changed' (locationId) reports progress. Resolves once the list is known.
   */
  checkTimeZones(locationId: string, ips?: string[]): Promise<TimeZoneReport>

  /** Stops a running check: robots not asked yet are left out. */
  stopTimeZoneCheck(locationId: string): Promise<void>

  // robot types
  getRobotTypes(): Promise<RobotType[]>

  saveRobotType(type: RobotType): Promise<RobotType[]>

  deleteRobotType(id: string): Promise<RobotType[]>

  // diagnosis skill (robot-log-diagnosis)
  getSkill(): Promise<SkillInfo | null>

  listSkillFiles(): Promise<SkillFile[]>

  readSkillFile(rel: string): Promise<SkillFileContent>

  /** Saves and bumps the skill's version; returns the text written (SKILL.md: with the new version). */
  writeSkillFile(rel: string, content: string): Promise<{ content: string; version: string }>

  createSkillPath(rel: string, isDir: boolean): Promise<void>

  renameSkillPath(from: string, to: string): Promise<void>

  deleteSkillPath(rel: string): Promise<void>

  initSkill(): Promise<SkillInfo>

  importSkill(
    srcPath: string,
    overwrite: boolean
  ): Promise<{ ok: boolean; exists?: boolean; error?: string }>

  installSkillToClaude(
    overwrite: boolean
  ): Promise<{ ok: boolean; exists?: boolean; path?: string }>

  exportSkill(): Promise<string | null>

  revealSkill(): Promise<void>

  /** The skill's scripts with summary and usage from their docstrings, and git status. */
  listSkillScripts(): Promise<SkillScript[]>

  /** Run one of the skill's Python scripts (python -I, from a temp folder) and return its output. */
  runSkillScript(rel: string, args: string[]): Promise<SkillScriptRun>

  /** Changes to the skill agents proposed (suggest_skill_update), newest first. */
  listSkillSuggestions(): Promise<SkillSuggestion[]>

  deleteSkillSuggestion(id: string): Promise<void>

  // analyses
  listAnalyses(): Promise<AnalysisMeta[]>

  getAnalysis(id: string): Promise<{ meta: AnalysisMeta; events: AnalysisEvent[] } | null>

  createAnalysis(input: NewAnalysisInput): Promise<AnalysisMeta>

  sendFollowUp(id: string, text: string): Promise<void>

  stopAnalysis(id: string): Promise<void>

  /**
   * Resumes the agent of an analysis that stopped or ended with an error, where it ended. `with`:
   * on this agent and model; the other agent takes over in a new session that reads the
   * conversation so far. `gemini`: an agy analysis goes on on Gemini models alone (after agy's
   * quota for the others ran out).
   */
  continueAnalysis(id: string, opts?: { gemini?: boolean; with?: ContinueChoice }): Promise<void>

  deleteAnalysis(id: string): Promise<void>

  renameAnalysis(id: string, title: string): Promise<void>

  readReport(id: string): Promise<string | null>

  /** Saves report.md, or its translation into `lang`, where the user picks. */
  exportReport(id: string, lang?: string): Promise<string | null>

  /** Saves the skill suggestions an analysis filed or ran into, as Markdown, where the user picks. */
  exportSkillSuggestions(id: string): Promise<string | null>

  /** The report's saved translations and the one in progress. */
  getReportTranslations(id: string): Promise<ReportTranslations>

  readReportTranslation(id: string, lang: string): Promise<string | null>

  /**
   * Starts translating report.md with the analysis' agent; resolves once started.
   * 'analysis:translation' events report progress, completion and errors.
   */
  translateReport(id: string, lang: ReportLanguage): Promise<void>

  cancelTranslation(id: string): Promise<void>

  deleteReportTranslation(id: string, lang: string): Promise<void>

  openWorkspace(id: string): Promise<void>

  previewSystemPrompt(dumpId: string, agent: AgentKind, reportLanguage?: string): Promise<string>

  // tickets to the support team
  /** What the Submit ticket dialog starts with, filled in from the analysis. */
  ticketSetup(analysisId: string): Promise<TicketSetup>

  /**
   * Has the analysis' agent rewrite a ticket's description; null when cancelled. 'ticket:rewrite'
   * events (analysisId, text) carry the text so far.
   */
  rewriteTicketDescription(analysisId: string, input: TicketRewriteInput): Promise<string | null>

  cancelTicketRewrite(analysisId: string): Promise<void>

  /** Asks for files to attach; [] when none are picked. */
  pickTicketFiles(): Promise<string[]>

  /**
   * Uploads the files and creates the ticket in the location's VOS project; 'ticket:progress'
   * events (analysisId, TicketProgress) say how far it is.
   */
  submitTicket(analysisId: string, input: TicketInput): Promise<AnalysisTicket>

  /** Stops a ticket being submitted while its files are still on their way. */
  cancelTicket(analysisId: string): Promise<void>

  /** Reads where the analysis' tickets stand now ('analyses:changed' when one moved on). */
  refreshTickets(analysisId: string): Promise<void>

  /**
   * Every ticket of a location's VOS project, newest first; with ALL_LOCATIONS, of every location
   * whose project is known.
   */
  listSiteTickets(locationId: string): Promise<SiteTicket[]>

  getSiteTicket(ticketId: number): Promise<SiteTicketDetail>

  /** Asks where to save a ticket's file and downloads it there; null when it was cancelled. */
  downloadTicketFile(file: SiteTicketFile): Promise<string | null>

  /** Opens VOS's Ticket Submission and copies the ticket's number, to search for there. */
  openTicketInVos(caseNo: string): Promise<void>

  // issues
  listIssues(): Promise<Issue[]>

  createIssue(input: IssueInput): Promise<Issue>

  /** Changes the fields given. What they were before and after is added to the issue's history. */
  updateIssue(id: string, patch: IssuePatch): Promise<Issue>

  /** Puts back what a history entry changed, as a change of its own (shared/issues.ts). */
  revertIssueChange(id: string, entryId: string): Promise<Issue>

  /** Makes the issue as that entry left it (the issue's own id: as it was created), notes aside. */
  restoreIssueVersion(id: string, entryId: string): Promise<Issue>

  addIssueNote(id: string, text: string): Promise<Issue>

  deleteIssueNote(id: string, noteId: string): Promise<Issue>

  deleteIssue(id: string): Promise<void>

  // events from main
  on(channel: RlaEventChannel, listener: (...args: unknown[]) => void): () => void
}

export type RlaEventChannel =
  | 'settings:changed'
  | 'library:changed'
  | 'media:changed'
  | 'jobs:changed'
  | 'robotTypes:changed'
  | 'skill:changed'
  | 'skillSuggestions:changed'
  | 'analyses:changed'
  | 'analysis:event'
  | 'analysis:translation'
  | 'issues:changed'
  | 'ticket:progress'
  | 'ticket:rewrite'
  | 'vos:changed'
  | 'vos:errorMapProgress'
  | 'vosApp:prompt'
  | 'vos:download'
  | 'vos:robotLogs'
  | 'timeZones:changed'
  | 'update:changed'
  | 'phone:changed'
