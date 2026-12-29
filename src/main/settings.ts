import { app } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { agyRule, locateAgent } from '@dawnlit/agent-harness'
import {
  type AgentKind,
  agentKindOf,
  ALL_LOCATIONS,
  DEFAULT_PHONE_PORT,
  isNightlyVersion,
  type Location,
  normalizeReportLanguage,
  type Settings,
  type VosProject
} from '../shared/types'
import { resolveUiLanguage, setLanguage, t, UI_LANGUAGES } from '../shared/i18n'
import { setDevToolsEnabled } from './devtools'
import { broadcast, paths, readJson, slugify, writeJson } from './util'

export const DEFAULT_LOCATION_ID = 'default'

const DEFAULT_ALLOWED_TOOLS = [
  'Skill',
  'Read',
  'Glob',
  'Grep',
  'Bash',
  'PowerShell',
  'Write',
  'Edit',
  'TodoWrite',
  'Task'
]

/** agy runs: shell commands are allowed (the skill runs Python scripts). */
const DEFAULT_AGY_ALLOW = [agyRule.command()]
/** agy runs: no web access, like Claude Code without WebFetch in the allowed tools. */
export const DEFAULT_AGY_DENY = agyRule.web()

const file = (): string => join(paths.data, 'settings.json')

let cache: Settings | null = null

/**
 * Writes settings.json one save after another, so the last change made is the one on disk: Settings
 * saves each change as it is made, and two writes at once could otherwise land out of order.
 */
let writing: Promise<void> = Promise.resolve()
function store(next: Settings): Promise<void> {
  const done = writing.then(() => writeJson(file(), next))
  writing = done.catch(() => {})
  return done
}

/** Default library folder for a location id (kept separate from the default library folder). */
function defaultLocationLibraryDir(id: string): string {
  return id === DEFAULT_LOCATION_ID ? paths.defaultLibrary : join(paths.locationLibraries, id)
}

/**
 * A CLI path saved before paths were found rather than stored: empty (found) when it is the one found
 * now, the bare name stored when none was, or a file that is gone; otherwise the path set.
 */
function keptPath(kind: AgentKind, stored: string | undefined): string {
  const path = stored?.trim() ?? ''
  if (!path || path === kind || !existsSync(path) || path === locateAgent(kind)) return ''
  return path
}

/** Settings shape from single-location versions, migrated into the default location on first load. */
interface LegacySettings extends Partial<Settings> {
  libraryDir?: string
  vosServer?: string
  vosProtocol?: 'https' | 'http'
  vosUser?: string
  vosCertFingerprint?: string
}

/** A VOS server address as host:port ("https://1.2.3.4:11015/" -> "1.2.3.4:11015"). */
export function normalizeServer(s: string): string {
  return s
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/\/.*$/, '')
}

/** The name a VOS project gives its location: its name, else its code. */
export const projectName = (p: VosProject): string => p.name.trim() || p.code

function normalizeLocation(raw: Partial<Location>, fallbackId: string): Location {
  const id = raw.id?.trim() || fallbackId
  return {
    id,
    // the VOS project's; until the server answers, its address
    name:
      raw.name?.trim() ||
      normalizeServer(raw.vosServer ?? '') ||
      (id === DEFAULT_LOCATION_ID ? 'Default' : id),
    libraryDir: raw.libraryDir?.trim() || defaultLocationLibraryDir(id),
    vosServer: raw.vosServer ?? '',
    vosProjectCode: raw.vosProjectCode?.trim() ?? '',
    vosProtocol: raw.vosProtocol === 'http' ? 'http' : 'https',
    vosUser: raw.vosUser ?? '',
    vosCertFingerprint: raw.vosCertFingerprint ?? '',
    floorPicksServer: raw.floorPicksServer?.trim() ?? '',
    floorPicksUser: raw.floorPicksUser?.trim() ?? '',
    timeZone: raw.timeZone?.trim() ?? '',
    notes: raw.notes ?? ''
  }
}

/** The system's languages, most preferred first, that the interface language follows when not set. */
export const systemLanguages = (): string[] => [
  ...app.getPreferredSystemLanguages(),
  app.getLocale()
]

const validUiLanguage = (l: unknown): string =>
  UI_LANGUAGES.some((u) => u.code === l) ? (l as string) : ''

/** Native dialogs and errors the main process shows follow the interface language. */
const applyUiLanguage = (s: Settings): void =>
  setLanguage(resolveUiLanguage(s.uiLanguage, systemLanguages()))

function defaults(): Settings {
  return {
    uiLanguage: '',
    agent: 'claude',
    claudePath: '',
    model: '',
    effort: '',
    allowedTools: DEFAULT_ALLOWED_TOOLS,
    reportLanguage: '',
    extraInstructions: '',
    locations: [
      normalizeLocation({ id: DEFAULT_LOCATION_ID, name: 'Default' }, DEFAULT_LOCATION_ID)
    ],
    activeLocationId: DEFAULT_LOCATION_ID,
    copyOnImport: true,
    backupArchives: false,
    archiveBackupDir: '',
    exportFormat: 'tar.gz',
    agyPath: '',
    agyModel: '',
    agyEffort: '',
    agyPlanner: '',
    agyExecutor: '',
    agyAllow: DEFAULT_AGY_ALLOW,
    agyDeny: DEFAULT_AGY_DENY,
    codexPath: '',
    codexModel: '',
    codexEffort: '',
    vosAutoFetch: true,
    vosHoursBefore: 2,
    vosRefreshSeconds: 60,
    vosAppPrompts: true,
    vosAppAutoSwitch: false,
    devTools: is.dev,
    phoneLink: false,
    phonePort: DEFAULT_PHONE_PORT,
    // a copy installed from a nightly keeps updating to nightlies, one from a release to releases
    nightlyUpdates: isNightlyVersion(app.getVersion())
  }
}

const validPort = (p: unknown): p is number =>
  Number.isInteger(p) && (p as number) >= 1024 && (p as number) <= 65535

export async function getSettings(): Promise<Settings> {
  if (cache) return cache
  const stored = await readJson<LegacySettings | null>(file(), null)
  const firstRun = stored === null
  const base = defaults()
  let migrated = false

  let locations: Location[]
  if (Array.isArray(stored?.locations) && stored.locations.length > 0) {
    const seen = new Set<string>()
    locations = []
    for (let i = 0; i < stored.locations.length; i++) {
      const loc = normalizeLocation(
        stored.locations[i] ?? {},
        i === 0 ? DEFAULT_LOCATION_ID : `location-${i + 1}`
      )
      if (seen.has(loc.id)) continue
      seen.add(loc.id)
      locations.push(loc)
    }
    if (!locations.length) locations = base.locations
  } else if (!firstRun && stored) {
    // Upgrade from a single-location settings.json: move per-site fields into the default location.
    migrated = true
    locations = [
      normalizeLocation(
        {
          id: DEFAULT_LOCATION_ID,
          name: 'Default',
          libraryDir: stored.libraryDir || paths.defaultLibrary,
          vosServer: stored.vosServer ?? '',
          vosProtocol: stored.vosProtocol === 'http' ? 'http' : 'https',
          vosUser: stored.vosUser ?? '',
          vosCertFingerprint: stored.vosCertFingerprint ?? '',
          notes: ''
        },
        DEFAULT_LOCATION_ID
      )
    ]
  } else {
    locations = base.locations
  }

  const storedActive = stored?.activeLocationId
  const activeLocationId =
    storedActive && (storedActive === ALL_LOCATIONS || locations.some((l) => l.id === storedActive))
      ? storedActive
      : locations[0].id

  const loaded: Settings = {
    uiLanguage: validUiLanguage(stored?.uiLanguage),
    agent: stored?.agent ? agentKindOf(stored.agent) : base.agent,
    claudePath: keptPath('claude', stored?.claudePath),
    model: stored?.model ?? base.model,
    effort: stored?.effort ?? base.effort,
    allowedTools: stored?.allowedTools ?? base.allowedTools,
    reportLanguage: normalizeReportLanguage(stored?.reportLanguage ?? base.reportLanguage),
    extraInstructions: stored?.extraInstructions ?? base.extraInstructions,
    locations,
    activeLocationId,
    copyOnImport: stored?.copyOnImport ?? base.copyOnImport,
    backupArchives: stored?.backupArchives ?? base.backupArchives,
    archiveBackupDir: stored?.archiveBackupDir ?? base.archiveBackupDir,
    exportFormat: stored?.exportFormat === '7z' ? '7z' : base.exportFormat,
    agyPath: keptPath('agy', stored?.agyPath),
    agyModel: stored?.agyModel ?? base.agyModel,
    agyEffort: stored?.agyEffort ?? base.agyEffort,
    agyPlanner: stored?.agyPlanner ?? base.agyPlanner,
    agyExecutor: stored?.agyExecutor ?? base.agyExecutor,
    agyAllow: stored?.agyAllow ?? base.agyAllow,
    agyDeny: stored?.agyDeny ?? base.agyDeny,
    codexPath: keptPath('codex', stored?.codexPath),
    codexModel: stored?.codexModel ?? base.codexModel,
    codexEffort: stored?.codexEffort ?? base.codexEffort,
    vosAutoFetch: stored?.vosAutoFetch ?? base.vosAutoFetch,
    vosHoursBefore: stored?.vosHoursBefore ?? base.vosHoursBefore,
    vosRefreshSeconds: stored?.vosRefreshSeconds ?? base.vosRefreshSeconds,
    vosAppPrompts: stored?.vosAppPrompts ?? base.vosAppPrompts,
    vosAppAutoSwitch: stored?.vosAppAutoSwitch ?? base.vosAppAutoSwitch,
    devTools: typeof stored?.devTools === 'boolean' ? stored.devTools : base.devTools,
    phoneLink: stored?.phoneLink === true,
    phonePort: validPort(stored?.phonePort) ? stored.phonePort : base.phonePort,
    nightlyUpdates:
      typeof stored?.nightlyUpdates === 'boolean' ? stored.nightlyUpdates : base.nightlyUpdates
  }
  cache = loaded
  setDevToolsEnabled(loaded.devTools)
  applyUiLanguage(loaded)

  if (firstRun || migrated) await store(loaded)
  return loaded
}

/** Settings as last loaded or saved, without waiting: null before the first load. */
export function cachedSettings(): Settings | null {
  return cache
}

/** Saves global settings (locations and activeLocationId are changed through their own helpers). */
export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings()
  const rest = { ...patch }
  delete rest.locations
  delete rest.activeLocationId
  if (rest.reportLanguage !== undefined) {
    rest.reportLanguage = normalizeReportLanguage(rest.reportLanguage)
  }
  if (rest.uiLanguage !== undefined) rest.uiLanguage = validUiLanguage(rest.uiLanguage)
  if (rest.exportFormat !== undefined && rest.exportFormat !== '7z') rest.exportFormat = 'tar.gz'
  if (rest.phonePort !== undefined && !validPort(rest.phonePort)) {
    throw new Error(t('The phone link port must be a whole number from 1024 to 65535'))
  }
  const next: Settings = { ...current, ...rest }
  cache = next
  await store(next)
  setDevToolsEnabled(next.devTools)
  applyUiLanguage(next)
  broadcast('settings:changed')
  return next
}

export async function setActiveLocation(id: string): Promise<Settings> {
  const current = await getSettings()
  if (id !== ALL_LOCATIONS && !current.locations.some((l) => l.id === id)) {
    throw new Error(`Location not found: ${id}`)
  }
  if (current.activeLocationId === id) return current
  const next: Settings = { ...current, activeLocationId: id }
  cache = next
  await store(next)
  broadcast('settings:changed')
  return next
}

export async function saveLocation(input: Location): Promise<{
  settings: Settings
  location: Location
  vosChanged: boolean
  libraryDirChanged: boolean
}> {
  const current = await getSettings()
  const existing = input.id ? current.locations.find((l) => l.id === input.id) : undefined
  const code = input.vosProjectCode?.trim() ?? ''
  const twin = code
    ? current.locations.find((l) => l.id !== existing?.id && l.vosProjectCode === code)
    : undefined
  if (twin) {
    throw new Error(
      t('This VOS server is the location {name} already: each VOS server is one location.', {
        name: twin.name
      })
    )
  }
  let id: string
  if (existing) {
    id = existing.id
  } else {
    const taken = new Set(['all', 'new', ...current.locations.map((l) => l.id)])
    const base = slugify(input.name) || slugify(code) || 'location'
    id = base
    for (let i = 2; taken.has(id); i++) id = `${base}-${i}`
  }
  const saved = normalizeLocation(
    {
      ...input,
      id,
      libraryDir: input.libraryDir.trim() || existing?.libraryDir || defaultLocationLibraryDir(id)
    },
    id
  )
  const vosKeys = ['vosServer', 'vosProtocol', 'vosUser', 'vosCertFingerprint'] as const
  const vosChanged = existing ? vosKeys.some((k) => existing[k] !== saved[k]) : false
  const libraryDirChanged = existing
    ? existing.libraryDir.toLowerCase() !== saved.libraryDir.toLowerCase()
    : true

  const locations = existing
    ? current.locations.map((l) => (l.id === id ? saved : l))
    : [...current.locations, saved]
  const next: Settings = { ...current, locations }
  cache = next
  await store(next)
  broadcast('settings:changed')
  return { settings: next, location: saved, vosChanged, libraryDirChanged }
}

/**
 * Keeps a location in step with what its VOS server answered as its project: the code when the
 * location had none (and no other location has it), the name when the code is the location's, and,
 * with `at`, the address the server was reached at (the VOS app's, for a server that moved). A
 * server answering with another project's code changes nothing: its address is another site's now.
 * Returns the location when it changed.
 */
export async function noteVosProject(
  id: string,
  project: VosProject,
  at?: { server: string; protocol: 'https' | 'http' }
): Promise<Location | null> {
  // read and written with no await between, so a change made meanwhile is not lost
  const current = cache ?? (await getSettings())
  const loc = current.locations.find((l) => l.id === id)
  if (!loc || !project.code) return null
  if (loc.vosProjectCode && loc.vosProjectCode !== project.code) return null
  if (current.locations.some((l) => l.id !== id && l.vosProjectCode === project.code)) return null
  const next: Location = {
    ...loc,
    vosProjectCode: project.code,
    name: projectName(project),
    ...(at ? { vosServer: at.server, vosProtocol: at.protocol } : {})
  }
  if (JSON.stringify(next) === JSON.stringify(loc)) return null
  const saved: Settings = {
    ...current,
    locations: current.locations.map((l) => (l.id === id ? next : l))
  }
  cache = saved
  await store(saved)
  broadcast('settings:changed')
  return next
}

export async function deleteLocation(
  id: string
): Promise<{ settings: Settings; fallbackId: string }> {
  const current = await getSettings()
  if (current.locations.length <= 1) throw new Error(t('At least one location is required'))
  if (!current.locations.some((l) => l.id === id)) throw new Error(`Location not found: ${id}`)
  const locations = current.locations.filter((l) => l.id !== id)
  const fallbackId = locations[0].id
  const activeLocationId = current.activeLocationId === id ? fallbackId : current.activeLocationId
  const next: Settings = { ...current, locations, activeLocationId }
  cache = next
  await store(next)
  broadcast('settings:changed')
  return { settings: next, fallbackId }
}

/**
 * Resolves a concrete location: the given id when it exists, else the active location (when not
 * ALL_LOCATIONS), else the first configured location.
 */
export function resolveLocation(s: Settings, locationId?: string): Location {
  if (locationId) {
    const exact = s.locations.find((l) => l.id === locationId)
    if (exact) return exact
  }
  if (s.activeLocationId !== ALL_LOCATIONS) {
    const active = s.locations.find((l) => l.id === s.activeLocationId)
    if (active) return active
  }
  return s.locations[0]
}
