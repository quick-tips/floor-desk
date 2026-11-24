import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { locateAgent } from '@dawnlit/agent-harness'
import type { AgentKind, Settings } from '../shared/types'
import { paths, readJson, writeJson } from './util'

export const DEFAULT_ALLOWED_TOOLS = [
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

/** agy runs: shell commands are allowed (the skills run Python scripts). */
export const DEFAULT_AGY_ALLOW = ['command(*)']
/** agy runs: no web access, like Claude Code without WebFetch in the allowed tools. */
export const DEFAULT_AGY_DENY = ['read_url(*)', 'execute_url(*)', 'download_url(*)']

const file = (): string => join(paths.data, 'settings.json')

let cache: Settings | null = null

/**
 * A CLI path saved before paths were found rather than stored: empty (found) when it is the one found
 * now, the bare name stored when none was, or a file that is gone; otherwise the path set.
 */
function keptPath(kind: AgentKind, stored: string | undefined): string {
  const path = stored?.trim() ?? ''
  if (!path || path === kind || !existsSync(path) || path === locateAgent(kind)) return ''
  return path
}

function defaults(): Settings {
  return {
    agent: 'claude',
    claudePath: '',
    model: '',
    effort: '',
    allowedTools: DEFAULT_ALLOWED_TOOLS,
    extraInstructions: '',
    libraryDir: paths.defaultLibrary,
    watchFolders: [],
    copyOnImport: true,
    autoExtractWatched: true,
    agyPath: '',
    agyModel: '',
    agyEffort: '',
    agyAllow: DEFAULT_AGY_ALLOW,
    agyDeny: DEFAULT_AGY_DENY,
    vosServer: '',
    vosProtocol: 'https',
    vosUser: '',
    vosCertFingerprint: '',
    vosAutoFetch: true,
    vosHoursBefore: 2
  }
}

export async function getSettings(): Promise<Settings> {
  if (cache) return cache
  const stored = await readJson<Partial<Settings> | null>(file(), null)
  const firstRun = stored === null
  cache = { ...defaults(), ...(stored ?? {}) }
  cache.claudePath = keptPath('claude', cache.claudePath)
  cache.agyPath = keptPath('agy', cache.agyPath)
  if (firstRun) {
    // Pre-fill the watch folder with the usual dump location when it exists.
    const logs = join(homedir(), 'Documents', 'Logs')
    if (existsSync(logs)) cache.watchFolders = [logs]
    await writeJson(file(), cache)
  }
  return cache
}

/** Settings as last loaded or saved, without waiting: null before the first load. */
export function cachedSettings(): Settings | null {
  return cache
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings()
  cache = { ...current, ...patch }
  await writeJson(file(), cache)
  return cache
}
