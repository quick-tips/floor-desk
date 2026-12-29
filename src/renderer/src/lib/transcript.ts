import type { AnalysisEvent } from '../../../shared/types'
import { t, tl } from './i18n'

export interface ToolResult {
  text: string
  images: { mediaType: string; data: string }[]
  isError: boolean
}

/** Input tokens by where they came from: Claude Code reports these per request and per turn; agy and Codex do not. */
export interface CacheUse {
  /** Read from the prompt cache. */
  read: number
  /** Sent in full and written to the cache for the next request. */
  written: number
  /** Sent in full, not cached. */
  uncached: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cacheUseOf(usage: any): CacheUse | null {
  if (typeof usage?.cache_read_input_tokens !== 'number') return null
  const n = (v: unknown): number => Number(v) || 0
  return {
    read: n(usage.cache_read_input_tokens),
    written: n(usage.cache_creation_input_tokens),
    uncached: n(usage.input_tokens)
  }
}

/** The share of input tokens read from the cache, 0-100 (rounded down: 100 only when all were), or null when there were none. */
export function cacheHitPercent(c: CacheUse): number | null {
  const total = c.read + c.written + c.uncached
  return total ? Math.floor((c.read / total) * 100) : null
}

export type TranscriptItem =
  | { kind: 'user'; key: string; text: string }
  /**
   * The user continued a stopped analysis; `text` is what the app told the agent, `with` the agent
   * and model chosen for it, `handoff` that the other agent took over in a new session.
   */
  | { kind: 'continued'; key: string; text: string; with?: string; handoff?: boolean }
  | { kind: 'text'; key: string; text: string; nested: boolean }
  | {
      kind: 'tool'
      key: string
      id: string
      name: string
      input: Record<string, unknown>
      result?: ToolResult
      nested: boolean
    }
  | { kind: 'skill-loaded'; key: string; text: string }
  | { kind: 'init'; key: string; model: string; skills: string[] }
  | {
      kind: 'result'
      key: string
      /** null: the agent does not report a cost (agy, Codex). */
      costUsd: number | null
      durationMs: number
      turns: number
      isError: boolean
      subtype: string
      text: string
      /** The whole turn's input tokens; null when the agent does not report the cache (agy, Codex). */
      cache: CacheUse | null
      /** The turn's first request: whether it started from a still-cached conversation. */
      firstRequest: CacheUse | null
    }
  | { kind: 'error'; key: string; text: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toolResultOf(block: any): ToolResult {
  const r: ToolResult = { text: '', images: [], isError: !!block.is_error }
  const c = block.content
  if (typeof c === 'string') r.text = c
  else if (Array.isArray(c)) {
    for (const part of c) {
      if (part?.type === 'text') r.text += (r.text ? '\n' : '') + part.text
      else if (part?.type === 'image' && part.source?.type === 'base64') {
        r.images.push({ mediaType: part.source.media_type, data: part.source.data })
      }
    }
  }
  return r
}

/** Turn the raw stream-json events into display items (tool calls paired with their results). */
export function buildTranscript(events: AnalysisEvent[]): TranscriptItem[] {
  const items: TranscriptItem[] = []
  const tools = new Map<string, Extract<TranscriptItem, { kind: 'tool' }>>()
  let n = 0
  const key = (): string => `k${n++}`
  // the usage of the first request after each message the app sent
  let firstRequest: CacheUse | null = null
  let awaitingFirst = false

  for (const e of events) {
    switch (e.type) {
      case 'app_user':
        items.push(
          e.continued
            ? {
                kind: 'continued',
                key: key(),
                text: e.text,
                ...(e.with ? { with: String(e.with) } : {}),
                ...(e.handoff ? { handoff: true } : {})
              }
            : { kind: 'user', key: key(), text: e.text }
        )
        firstRequest = null
        awaitingFirst = true
        break
      case 'app_error':
        items.push({ kind: 'error', key: key(), text: e.text })
        break
      case 'system':
        if (e.subtype === 'init') {
          const skills: string[] = Array.isArray(e.skills) ? e.skills : []
          items.push({ kind: 'init', key: key(), model: e.model ?? '', skills })
        }
        break
      case 'assistant': {
        const nested = !!e.parent_tool_use_id
        if (awaitingFirst && !nested) {
          firstRequest = cacheUseOf(e.message?.usage)
          awaitingFirst = false
        }
        for (const b of e.message?.content ?? []) {
          if (b.type === 'text' && b.text?.trim()) {
            items.push({ kind: 'text', key: key(), text: b.text, nested })
          } else if (b.type === 'tool_use') {
            const t = {
              kind: 'tool' as const,
              key: key(),
              id: b.id,
              name: b.name,
              input: b.input ?? {},
              nested
            }
            tools.set(b.id, t)
            items.push(t)
          }
        }
        break
      }
      case 'user': {
        const content = e.message?.content
        if (typeof content === 'string') {
          if (content.startsWith('Base directory for this skill'))
            items.push({ kind: 'skill-loaded', key: key(), text: content })
          break
        }
        for (const b of content ?? []) {
          if (b.type === 'tool_result') {
            const t = tools.get(b.tool_use_id)
            if (t) t.result = toolResultOf(b)
          } else if (
            b.type === 'text' &&
            typeof b.text === 'string' &&
            b.text.startsWith('Base directory for this skill')
          ) {
            items.push({ kind: 'skill-loaded', key: key(), text: b.text })
          }
        }
        break
      }
      case 'result':
        items.push({
          kind: 'result',
          key: key(),
          costUsd: e.cost_unknown ? null : Number(e.total_cost_usd) || 0,
          durationMs: Number(e.duration_ms) || 0,
          turns: Number(e.num_turns) || 0,
          isError: !!e.is_error,
          subtype: String(e.subtype ?? ''),
          text: typeof e.result === 'string' ? e.result : '',
          cache: cacheUseOf(e.usage),
          firstRequest
        })
        break
    }
  }
  return items
}

/** The app's own MCP tools (src/main/mcp/tools.ts), as Claude Code names them; agy's are renamed so. */
const APP_TOOL_PREFIX = 'mcp__rla__'

const APP_TOOL_LABELS: Record<string, string> = {
  vos_errors: tl('VOS errors'),
  vos_events: tl('VOS events'),
  fleet_faults: tl('Fleet faults'),
  robot_states: tl('Robot states'),
  robot_history: tl('Robot history'),
  search_analyses: tl('Search analyses'),
  read_report: tl('Read report'),
  find_dumps: tl('Find dumps'),
  fetch_robot_logs: tl('Download robot logs'),
  record_findings: tl('Record findings'),
  skill_suggestions: tl('Skill suggestions'),
  suggest_skill_update: tl('Suggest skill update')
}

/** The name shown for a tool: the app's own by what they do, the rest as the agent names them. */
export function toolLabel(name: string): string {
  if (!name.startsWith(APP_TOOL_PREFIX)) return name
  const tool = name.slice(APP_TOOL_PREFIX.length)
  return APP_TOOL_LABELS[tool] ? t(APP_TOOL_LABELS[tool]) : tool
}

function appToolSummary(tool: string, input: Record<string, unknown>): string {
  const s = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '')
  const list = (k: string): string =>
    Array.isArray(input[k]) ? (input[k] as unknown[]).map(String).join(', ') : ''
  const window =
    s('from') || s('to') ? `${s('from') || '…'} → ${s('to') || '…'}` : t('around the collection')
  switch (tool) {
    case 'vos_errors':
      return [window, list('codes')].filter(Boolean).join(' · ')
    case 'vos_events':
      return [input.all_robots ? t('all robots') : '', s('kind'), s('text'), window]
        .filter(Boolean)
        .join(' · ')
    case 'fleet_faults':
      return [s('code'), s('from') || s('to') ? window : t('±7 days')].filter(Boolean).join(' · ')
    case 'robot_states':
      return [
        input.all_robots ? t('all robots') : s('robot') || t('this robot'),
        list('codes'),
        s('job'),
        window
      ]
        .filter(Boolean)
        .join(' · ')
    case 'search_analyses':
      return [
        s('code'),
        s('category'),
        s('text') && `"${s('text')}"`,
        input.all_locations ? t('all locations') : ''
      ]
        .filter(Boolean)
        .join(' · ')
    case 'read_report':
      return s('analysis_id')
    case 'find_dumps':
      return [s('robot') || t('all robots'), s('at')].filter(Boolean).join(' · ')
    case 'fetch_robot_logs':
      return s('download_id')
        ? t('waiting for {id}', { id: s('download_id') })
        : [s('robot') || t('this robot'), s('at'), `±${input.minutes ?? 15} min`]
            .filter(Boolean)
            .join(' · ')
    case 'record_findings':
      return [list('codes'), s('cause')].filter(Boolean).join(' — ')
    case 'skill_suggestions':
      return s('file')
    case 'suggest_skill_update':
      return s('same_as')
        ? t('also ran into {id}', { id: s('same_as') })
        : `${s('file')} — ${s('title')}`
    default:
      return ''
  }
}

/** One-line summary of a tool call for the collapsed row. */
export function toolSummary(name: string, input: Record<string, unknown>): string {
  const s = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '')
  if (name.startsWith(APP_TOOL_PREFIX))
    return appToolSummary(name.slice(APP_TOOL_PREFIX.length), input)
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return s('description') ? `${s('description')} — ${s('command')}` : s('command')
    case 'Read': {
      const extra = input.offset ? ` ${t('(from line {n})', { n: Number(input.offset) })}` : ''
      return s('file_path') + extra
    }
    case 'Write':
    case 'Edit':
      return s('file_path')
    case 'Grep':
      return `/${s('pattern')}/ ${s('path') || s('glob')}`.trim()
    case 'Glob':
      return `${s('pattern')} ${s('path')}`.trim()
    case 'Skill':
      return s('skill')
    case 'Task':
    case 'Agent':
      return s('description') || s('prompt').slice(0, 120)
    case 'TodoWrite':
      return Array.isArray(input.todos) ? t('{n} items', { n: input.todos.length }) : ''
    // agy (Antigravity CLI) tools
    case 'run_command':
      return s('CommandLine')
    case 'grep_search':
      return `/${s('Query')}/ ${s('SearchPath')}`.trim()
    case 'find_by_name':
      return `${s('Pattern')} ${s('SearchDirectory')}`.trim()
    // Codex tools
    case 'shell':
      return shellCommand(s('command'))
    case 'apply_patch':
      return Array.isArray(input.changes)
        ? input.changes
            .map((c) =>
              c && typeof c === 'object' ? String((c as { path?: unknown }).path ?? '') : ''
            )
            .filter(Boolean)
            .join(', ')
        : ''
    case 'todo_list':
      return Array.isArray(input.items) ? t('{n} items', { n: input.items.length }) : ''
    default: {
      // agy tools name their main argument differently (Path, AbsolutePath, TargetFile, …)
      const main = AGY_MAIN_ARGS.map(s).find(Boolean)
      return main || JSON.stringify(input).slice(0, 160)
    }
  }
}

const AGY_MAIN_ARGS = [
  'CommandLine',
  'Path',
  'AbsolutePath',
  'TargetFile',
  'File',
  'DirectoryPath',
  'SearchPath',
  'Query',
  'query',
  'Url',
  'url'
]

/**
 * A Codex command without the shell it runs in: `"…\\powershell.exe" -Command "type log.txt"`
 * is shown as `type log.txt`.
 */
function shellCommand(command: string): string {
  const m =
    /^(?:"[^"]*?|[^"\s]*?)\b(?:powershell|pwsh|cmd|bash|zsh|sh)(?:\.exe)?"?\s+(?:-NoProfile\s+|-NoLogo\s+)*(?:-Command|-c|-lc|\/c)\s+([\s\S]+)$/i.exec(
      command
    )
  if (!m) return command
  const inner = m[1].trim()
  const quoted = /^(["'])([\s\S]*)\1$/.exec(inner)
  // inside double quotes Codex doubles each backslash
  return quoted ? (quoted[1] === '"' ? quoted[2].replace(/\\\\/g, '\\') : quoted[2]) : inner
}

const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'run_command', 'shell'])
const SEARCH_TOOLS = new Set(['Grep', 'Glob', 'grep_search', 'find_by_name', 'list_dir'])
const FILE_TOOLS = new Set([
  'apply_patch',
  'Read',
  'Write',
  'Edit',
  'read_file',
  'view_file',
  'write_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'sed_file'
])

export type ToolKind = 'shell' | 'skill' | 'search' | 'file' | 'app' | 'other'

export function toolKind(name: string): ToolKind {
  if (name.startsWith(APP_TOOL_PREFIX)) return 'app'
  if (SHELL_TOOLS.has(name)) return 'shell'
  if (name === 'Skill') return 'skill'
  if (SEARCH_TOOLS.has(name)) return 'search'
  if (FILE_TOOLS.has(name)) return 'file'
  return 'other'
}
