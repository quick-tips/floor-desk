import { execFile, execFileSync } from 'child_process'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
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

/** Usual install locations when the CLI is not on PATH. */
function cliCandidates(kind: AgentKind): string[] {
  const home = homedir()
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local')
    return kind === 'claude'
      ? [join(home, '.local', 'bin', 'claude.exe')]
      : [join(local, 'agy', 'bin', 'agy.exe'), join(home, '.local', 'bin', 'agy.exe')]
  }
  return [join(home, '.local', 'bin', kind), `/usr/local/bin/${kind}`, `/opt/homebrew/bin/${kind}`]
}

export function detectCli(kind: AgentKind): string {
  const isWin = process.platform === 'win32'
  try {
    const out = execFileSync(isWin ? 'where.exe' : 'which', [kind], {
      encoding: 'utf8',
      windowsHide: true
    })
    const hits = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const exe = hits.find((h) => /\.exe$/i.test(h)) ?? hits[0]
    if (exe) return exe
  } catch {
    // not on PATH
  }
  return cliCandidates(kind).find((c) => existsSync(c)) ?? kind
}

export function testCli(cliPath: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(
      cliPath,
      ['--version'],
      { windowsHide: true, timeout: 20000, shell: /\.(cmd|bat)$/i.test(cliPath) },
      (err, stdout, stderr) => {
        if (err) resolve({ ok: false, output: String(stderr || err.message).trim() })
        else resolve({ ok: true, output: String(stdout).trim() })
      }
    )
  })
}

function defaults(): Settings {
  return {
    agent: 'claude',
    claudePath: detectCli('claude'),
    model: '',
    effort: '',
    allowedTools: DEFAULT_ALLOWED_TOOLS,
    extraInstructions: '',
    libraryDir: paths.defaultLibrary,
    watchFolders: [],
    copyOnImport: true,
    autoExtractWatched: true,
    maxBudgetUsd: null,
    agyPath: detectCli('agy'),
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
  if (!cache.claudePath || (!existsSync(cache.claudePath) && cache.claudePath !== 'claude')) {
    cache.claudePath = detectCli('claude')
  }
  if (!cache.agyPath || (!existsSync(cache.agyPath) && cache.agyPath !== 'agy')) {
    cache.agyPath = detectCli('agy')
  }
  if (firstRun) {
    // Pre-fill the watch folder with the usual dump location when it exists.
    const logs = join(homedir(), 'Documents', 'Logs')
    if (existsSync(logs)) cache.watchFolders = [logs]
    await writeJson(file(), cache)
  }
  return cache
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings()
  cache = { ...current, ...patch }
  await writeJson(file(), cache)
  return cache
}
