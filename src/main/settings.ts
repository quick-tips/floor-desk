import { execFile, execFileSync } from 'child_process'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { Settings } from '../shared/types'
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

const file = (): string => join(paths.data, 'settings.json')

let cache: Settings | null = null

export function detectClaude(): string {
  const isWin = process.platform === 'win32'
  try {
    const out = execFileSync(isWin ? 'where.exe' : 'which', ['claude'], {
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
  const candidates = isWin
    ? [join(homedir(), '.local', 'bin', 'claude.exe')]
    : [
        join(homedir(), '.local', 'bin', 'claude'),
        '/usr/local/bin/claude',
        '/opt/homebrew/bin/claude'
      ]
  return candidates.find((c) => existsSync(c)) ?? 'claude'
}

export function testClaude(claudePath: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(
      claudePath,
      ['--version'],
      { windowsHide: true, timeout: 20000, shell: /\.(cmd|bat)$/i.test(claudePath) },
      (err, stdout, stderr) => {
        if (err) resolve({ ok: false, output: String(stderr || err.message).trim() })
        else resolve({ ok: true, output: String(stdout).trim() })
      }
    )
  })
}

function defaults(): Settings {
  return {
    claudePath: detectClaude(),
    model: '',
    effort: '',
    allowedTools: DEFAULT_ALLOWED_TOOLS,
    extraInstructions: '',
    libraryDir: paths.defaultLibrary,
    watchFolders: [],
    copyOnImport: true,
    autoExtractWatched: true,
    maxBudgetUsd: null,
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
    cache.claudePath = detectClaude()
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
