// Codex (OpenAI's Codex CLI) support. agent-harness knows Claude Code and agy; Codex is added to it
// here as an AgentDefinition: where it is installed, how it stands (its version, sign-in and plan
// usage) and its models, all asked of `codex app-server`, and a reader for its runs.
//
// A turn is `codex exec --json` (`codex exec resume <thread> --json` for follow-ups), the message
// on stdin. It prints JSONL events (thread.started, item.started / item.completed for each reply,
// command, MCP tool call or file change, turn.completed or turn.failed), which codexStreamReader
// reads into the harness's events and codexConverter into the app's (see convert.ts).

import type { ChildProcessWithoutNullStreams } from 'child_process'
import { randomUUID } from 'crypto'
import { app } from 'electron'
import { readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { createInterface } from 'readline'
import {
  type AgentCheck,
  type AgentDefinition,
  type AgentEvent,
  type AgentModel,
  type AgentStreamReader,
  type AgentToolCall,
  killTree,
  runCommand,
  spawnAgent,
  type UsageWindow
} from '@dawnlit/agent-harness'
import { StreamConverter } from './convert'
import { MCP_SERVER } from './mcp/names'

export const CODEX_NOT_INSTALLED =
  'Not installed: Codex is neither where its installer puts it nor on the PATH.'

/**
 * Codex reads AGENTS.md in the working directory as the project's instructions, up to this size
 * (its project_doc_max_bytes, 32 KiB): the app's longer prompts start with a pointer to the rest.
 */
export const CODEX_RULE_FILE_LIMIT = 32_000

/** Long enough for the app server to start and ask OpenAI for the account, its limits and models. */
const APP_SERVER_TIMEOUT_MS = 45_000

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = Record<string, any>

const isObject = (v: unknown): v is Loose =>
  v !== null && typeof v === 'object' && !Array.isArray(v)

function asObject(line: string | object): Loose | undefined {
  if (typeof line !== 'string') return isObject(line) ? line : undefined
  try {
    const v: unknown = JSON.parse(line)
    return isObject(v) ? v : undefined
  } catch {
    // Codex talking, not one of its events
    return undefined
  }
}

const codexHome = (env: NodeJS.ProcessEnv = process.env): string =>
  env.CODEX_HOME || join(homedir(), '.codex')

// ---------------------------------------------------------------- the app server

interface Answer {
  result?: Loose
  error?: { message?: string }
}

const lastLine = (text: string): string => text.trim().split('\n').at(-1)?.trim() ?? ''

/**
 * Asks `codex app-server` (JSON-RPC, a JSON object a line on stdin and stdout) each of `calls`, and
 * stops it once all are answered. A call it answers with an error is given as one; the whole
 * rejects when the server cannot start, exits first, or does not answer in time.
 */
function askAppServer(
  exe: string,
  calls: { method: string; params?: Loose }[],
  signal?: AbortSignal
): Promise<Answer[]> {
  const timeout = AbortSignal.timeout(APP_SERVER_TIMEOUT_MS)
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
  return new Promise((resolve, reject) => {
    if (stop.aborted) return reject(new Error('Codex did not answer in time.'))
    let child: ChildProcessWithoutNullStreams
    try {
      child = spawnAgent(exe, ['app-server'], { cwd: homedir() })
    } catch (e) {
      return reject(e)
    }
    const answers = new Map<number, Answer>()
    let stderr = ''
    let settled = false
    const finish = (done: () => void): void => {
      if (settled) return
      settled = true
      stop.removeEventListener('abort', abort)
      killTree(child)
      done()
    }
    const abort = (): void =>
      finish(() =>
        reject(
          new Error(
            timeout.aborted
              ? `Codex did not answer within ${APP_SERVER_TIMEOUT_MS / 1000} seconds.`
              : 'Asking Codex was cancelled.'
          )
        )
      )
    stop.addEventListener('abort', abort, { once: true })

    createInterface({ input: child.stdout }).on('line', (line) => {
      const msg = asObject(line)
      // answers carry the id of the call; notifications (no id) and initialize's (0) are not asked for
      if (!msg || typeof msg.id !== 'number' || msg.id < 1 || msg.id > calls.length) return
      answers.set(msg.id, { result: msg.result, error: msg.error })
      if (answers.size === calls.length)
        finish(() => resolve(calls.map((_, i) => answers.get(i + 1) ?? {})))
    })
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr = (stderr + c).slice(-4000)))
    child.on('error', (e) => finish(() => reject(e)))
    child.on('close', (code) =>
      finish(() => reject(new Error(lastLine(stderr) || `codex app-server exited with ${code}.`)))
    )
    child.stdin.on('error', () => undefined)
    const lines = [
      {
        id: 0,
        method: 'initialize',
        params: { clientInfo: { name: 'floordesk', title: 'FloorDesk', version: app.getVersion() } }
      },
      { method: 'initialized' },
      ...calls.map((c, i) => ({ id: i + 1, method: c.method, params: c.params ?? {} }))
    ]
    // stdin stays open: the server stops when it closes, perhaps before it has answered
    child.stdin.write(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  })
}

/** What an answer holds, or a rejection with what Codex said went wrong. */
function resultOf(answer: Answer, what: string): Loose {
  if (answer.error)
    throw new Error(`Codex did not give ${what}: ${answer.error.message ?? 'error'}`)
  return answer.result ?? {}
}

/** `model/list`'s models, as the pickers offer them: those Codex does not hide. */
function readModels(result: Loose): AgentModel[] {
  const data: unknown[] = Array.isArray(result.data) ? result.data : []
  return data.filter(isObject).flatMap((m) => {
    const id = String(m.id ?? m.model ?? '')
    if (!id || m.hidden === true) return []
    const levels: unknown[] = Array.isArray(m.supportedReasoningEfforts)
      ? m.supportedReasoningEfforts
      : []
    return [
      {
        id,
        label: String(m.displayName || id),
        ...(typeof m.description === 'string' && m.description
          ? { description: m.description }
          : {}),
        efforts: levels
          .map((l) => (isObject(l) ? String(l.reasoningEffort ?? '') : String(l)))
          .filter(Boolean)
      }
    ]
  })
}

/** A limit's window in words: 300 minutes is "5 hours", 10080 "week". */
function windowLabel(minutes: unknown): string {
  const m = Number(minutes)
  if (!(m > 0)) return ''
  if (m === 10_080) return 'week'
  if (m % 1440 === 0) return m === 1440 ? 'day' : `${m / 1440} days`
  if (m % 60 === 0) return m === 60 ? 'hour' : `${m / 60} hours`
  return `${m} minutes`
}

/** `account/rateLimits/read`'s windows: each limit's primary and secondary. */
function readUsage(result: Loose): UsageWindow[] {
  const byId = isObject(result.rateLimitsByLimitId) ? Object.values(result.rateLimitsByLimitId) : []
  const limits = (byId.length ? byId : [result.rateLimits]).filter(isObject)
  return limits.flatMap((limit) =>
    [limit.primary, limit.secondary].filter(isObject).map((w) => {
      const span = windowLabel(w.windowDurationMins)
      const name =
        typeof limit.limitName === 'string' && limit.limitName ? limit.limitName : 'Codex'
      return {
        label: span ? `${name} · ${span}` : name,
        percentUsed: Math.max(0, Math.min(100, Number(w.usedPercent) || 0)),
        resetsAt: Number(w.resetsAt) > 0 ? new Date(Number(w.resetsAt) * 1000).toISOString() : null
      }
    })
  )
}

/** Who `account/read` says is signed in, or null when no one is. */
function signedInAs(result: Loose): string | null {
  const a = result.account
  if (!isObject(a)) return null
  if (a.type === 'apiKey') return 'Signed in with an API key'
  const plan = typeof a.planType === 'string' && a.planType ? ` · ${a.planType} plan` : ''
  return `Signed in with ChatGPT${a.email ? ` as ${a.email}` : ''}${plan}`
}

async function codexCheck(exe: string, { signal }: { signal: AbortSignal }): Promise<AgentCheck> {
  const said: string[] = []
  const exited = await runCommand(exe, ['--version'], { signal, onLine: (l) => said.push(l) })
  if (exited.code !== 0)
    return {
      version: null,
      ready: false,
      detail: lastLine(exited.stderr) || `codex exited with ${exited.code}.`
    }
  // "codex-cli 0.177.0"
  const version =
    said
      .join(' ')
      .trim()
      .replace(/^codex(-cli)?\s+/i, '') || null
  const [account, limits, models] = await askAppServer(
    exe,
    [{ method: 'account/read' }, { method: 'account/rateLimits/read' }, { method: 'model/list' }],
    signal
  )
  const who = signedInAs(resultOf(account, 'its sign-in'))
  if (!who)
    return {
      version,
      ready: false,
      detail: 'Not signed in: run `codex login` in a terminal.'
    }
  return {
    version,
    ready: true,
    detail: who,
    // an API key has no plan limits to read
    usage: limits.error ? [] : readUsage(limits.result ?? {}),
    ...(models.error ? {} : { models: readModels(models.result ?? {}) })
  }
}

/** Codex, as agent-harness is taught it. */
export const codexAgent: AgentDefinition = {
  id: 'codex',
  name: 'Codex',
  command: 'codex',
  notInstalled: CODEX_NOT_INSTALLED,
  installPaths: ({ home, env }) =>
    process.platform === 'win32'
      ? [
          // the standalone installer's folder, and where it keeps the current version
          join(
            env.LOCALAPPDATA || join(home, 'AppData', 'Local'),
            'Programs',
            'OpenAI',
            'Codex',
            'bin',
            'codex.exe'
          ),
          join(codexHome(env), 'packages', 'standalone', 'current', 'bin', 'codex.exe')
        ]
      : [
          join(codexHome(env), 'packages', 'standalone', 'current', 'bin', 'codex'),
          '/Applications/Codex.app/Contents/Resources/codex'
        ],
  check: codexCheck,
  async models(exe) {
    const [answer] = await askAppServer(exe, [{ method: 'model/list' }])
    const models = readModels(resultOf(answer, 'its models'))
    if (!models.length) throw new Error('Codex listed no models.')
    return models
  },
  async usage(exe, { signal }) {
    const [answer] = await askAppServer(exe, [{ method: 'account/rateLimits/read' }], signal)
    return readUsage(resultOf(answer, 'its usage'))
  },
  reader: () => codexStreamReader()
}

// ---------------------------------------------------------------- a run

/**
 * The Windows sandbox Codex is set up with in its config.toml (`[windows] sandbox`, which the Codex
 * app sets). A run ignores that file (see codexArgs), and without a sandbox `codex exec` refuses
 * every command, so it is passed on; unset, the unelevated sandbox, which needs no setup.
 */
export function codexWindowsSandbox(): string {
  let text: string
  try {
    text = readFileSync(join(codexHome(), 'config.toml'), 'utf8')
  } catch {
    return 'unelevated'
  }
  let table = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const header = /^\[\s*([^\]]+?)\s*\]/.exec(line)
    if (header) {
      table = header[1]
      continue
    }
    const m = /^([\w.-]+)\s*=\s*["']([^"']*)["']/.exec(line)
    if (m && (table ? `${table}.${m[1]}` : m[1]) === 'windows.sandbox' && m[2]) return m[2]
  }
  return 'unelevated'
}

/** One `-c key=value`, the value a TOML string. */
const config = (key: string, value: string): string[] => ['-c', `${key}=${JSON.stringify(value)}`]

/** The command line for one turn; the message goes on stdin. */
export function codexArgs(opts: {
  /** The app's MCP server, at this run's URL. Absent, the run has none. */
  mcpUrl?: string
  /** workspace-write: commands write in the working directory (and temp) only. */
  sandbox: 'workspace-write' | 'read-only'
  /** Empty: Codex's default. */
  model: string
  effort: string
  /** The thread to go on with, for a follow-up. */
  sessionId?: string
  /** Not kept, as a one-shot run that is never resumed. */
  ephemeral?: boolean
}): string[] {
  const args = [
    'exec',
    ...(opts.sessionId ? ['resume'] : []),
    '--json',
    // the workspace is not a git repository
    '--skip-git-repo-check',
    // like Claude Code's --setting-sources project: none of the user's config.toml (its MCP
    // servers, plugins such as computer use, notify hooks, default model)
    '--ignore-user-config',
    ...(opts.ephemeral ? ['--ephemeral'] : []),
    // headless: nothing can be approved, so nothing is asked; the sandbox holds the run in instead
    // (`exec resume` takes no --sandbox, so both are set as config)
    ...config('approval_policy', 'never'),
    ...config('sandbox_mode', opts.sandbox),
    ...(process.platform === 'win32' ? config('windows.sandbox', codexWindowsSandbox()) : []),
    ...(opts.mcpUrl
      ? [
          ...config(`mcp_servers.${MCP_SERVER}.url`, opts.mcpUrl),
          // the app's own tools, which would otherwise wait for an approval no one can give
          ...config(`mcp_servers.${MCP_SERVER}.default_tools_approval_mode`, 'approve')
        ]
      : [])
  ]
  if (opts.model) args.push('-m', opts.model)
  if (opts.effort) args.push(...config('model_reasoning_effort', opts.effort))
  if (opts.sessionId) args.push(opts.sessionId)
  // the message comes on stdin
  args.push('-')
  return args
}

/** A tool call as Codex reports one of its items: a command, an MCP tool call, a file change, … */
function toolCallOf(item: Loose): AgentToolCall {
  const id = String(item.id)
  switch (item.type) {
    case 'command_execution':
      return { id, name: 'shell', input: { command: String(item.command ?? '') } }
    case 'mcp_tool_call': {
      const args: unknown = item.arguments ?? {}
      const tool = String(item.tool ?? '')
      return {
        id,
        name: tool,
        input: isObject(args) ? args : { arguments: args },
        mcp: { server: String(item.server ?? ''), tool, args }
      }
    }
    case 'file_change':
      return { id, name: 'apply_patch', input: { changes: item.changes ?? [] } }
    case 'web_search':
      return { id, name: 'web_search', input: { query: String(item.query ?? '') } }
    case 'todo_list':
      return { id, name: 'todo_list', input: { items: item.items ?? [] } }
    default: {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { id: _id, type, status: _status, ...input } = item
      return { id, name: String(type ?? 'tool'), input }
    }
  }
}

/** What a completed item gave back, and whether it failed. */
function toolResultOf(item: Loose): { output: string; isError: boolean } {
  const failed = item.status === 'failed' || item.status === 'declined'
  switch (item.type) {
    case 'command_execution': {
      const code = typeof item.exit_code === 'number' ? item.exit_code : null
      const isError = failed || (code !== null && code !== 0)
      const output = String(item.aggregated_output ?? '')
      if (output || !isError) return { output, isError }
      return {
        output: code === null ? 'The command was refused or did not start.' : `Exit code ${code}`,
        isError
      }
    }
    case 'mcp_tool_call': {
      if (item.error)
        return { output: String(item.error.message ?? JSON.stringify(item.error)), isError: true }
      const r: Loose = isObject(item.result) ? item.result : {}
      const parts: unknown[] = Array.isArray(r.content) ? r.content : []
      const text = parts
        .filter((p): p is Loose => isObject(p) && p.type === 'text')
        .map((p) => String(p.text ?? ''))
        .join('\n')
      return {
        output: text || (r.structured_content ? JSON.stringify(r.structured_content) : ''),
        isError: failed || r.is_error === true
      }
    }
    case 'file_change': {
      const changes: unknown[] = Array.isArray(item.changes) ? item.changes : []
      return {
        output: changes
          .filter(isObject)
          .map((c) => `${c.kind ?? 'update'} ${c.path ?? ''}`.trim())
          .join('\n'),
        isError: failed
      }
    }
    case 'todo_list': {
      const items: unknown[] = Array.isArray(item.items) ? item.items : []
      return {
        output: items
          .filter(isObject)
          .map((t) => `${t.completed ? '[x]' : '[ ]'} ${t.text ?? ''}`)
          .join('\n'),
        isError: failed
      }
    }
    default:
      return { output: '', isError: failed }
  }
}

/** A reader for a Codex run, which also keeps what Codex last said went wrong. */
export interface CodexStreamReader extends AgentStreamReader {
  /**
   * Codex's last `error` event: why a run that ends before its turn does (not signed in, say)
   * ended, as Codex says it on stdout. Empty when it said nothing.
   */
  readonly error: string
}

/** Reads one `codex exec --json` run into the harness's events. Make one per run. */
export function codexStreamReader(): CodexStreamReader {
  let sessionId = ''
  /** The latest reply: what the turn's result answers with. */
  let response = ''
  /** What Codex last said went wrong (it says "Reconnecting…" this way too, and goes on). */
  let error = ''
  /** Tool calls already announced, by item id, so one only reported completed is announced first. */
  const called = new Map<string, AgentToolCall>()
  const startedAt = Date.now()

  const item = (event: string, it: unknown): AgentEvent[] => {
    if (!isObject(it) || typeof it.id !== 'string') return []
    const done = event === 'item.completed'
    switch (it.type) {
      case 'agent_message':
        if (!done) return []
        response = String(it.text ?? '')
        return [{ type: 'text', id: it.id, text: response }]
      case 'reasoning':
        return done ? [{ type: 'thinking', id: it.id, text: String(it.text ?? '') }] : []
      case 'error':
        // a warning, such as a model Codex has no metadata for: the run goes on
        return []
      default: {
        const out: AgentEvent[] = []
        let call = called.get(it.id)
        if (!call) {
          call = toolCallOf(it)
          called.set(it.id, call)
          out.push({ type: 'tool-call', call })
        }
        if (done) out.push({ type: 'tool-result', call, ...toolResultOf(it) })
        return out
      }
    }
  }

  const result = (ok: boolean, usage?: unknown, message?: string): AgentEvent => ({
    type: 'result',
    result: {
      ok,
      status: ok ? 'success' : 'error',
      sessionId,
      response,
      ...(ok ? {} : { error: message || error || 'Codex ended the turn with an error.' }),
      durationMs: Date.now() - startedAt,
      ...(isObject(usage) ? { usage } : {}),
      denied: []
    }
  })

  return {
    get sessionId() {
      return sessionId
    },
    get error() {
      return error
    },
    read(line) {
      const e = asObject(line)
      if (!e) return []
      switch (e.type) {
        case 'thread.started':
          sessionId = String(e.thread_id ?? sessionId)
          return [{ type: 'init', sessionId }]
        case 'item.started':
        case 'item.updated':
        case 'item.completed':
          return item(e.type, e.item)
        case 'turn.completed':
          return [result(true, e.usage)]
        case 'turn.failed':
          return [result(false, undefined, isObject(e.error) ? String(e.error.message ?? '') : '')]
        case 'error':
          error = String(e.message ?? '')
          return []
        default:
          return []
      }
    }
  }
}

/** Converts one Codex run's output into the app's events. Create one per process. */
export function codexConverter(
  /** The run's reader. */
  reader: CodexStreamReader,
  /** Shown as the model: Codex's events do not name it. */
  modelHint: string,
  /** Skill installed in the workspace (Codex's events do not list skills). */
  skills: string[]
): StreamConverter {
  // Codex numbers its items afresh in each run, so a run's ids carry a prefix of their own
  const run = randomUUID().slice(0, 8)
  return new StreamConverter(reader, {
    modelHint: modelHint || 'Codex default model',
    skills,
    idOf: (step) => `codex-${run}-${step}`,
    toolName: (call) =>
      call.mcp
        ? { name: `mcp__${call.mcp.server}__${call.mcp.tool}`, input: call.mcp.args }
        : { name: call.name, input: call.input }
  })
}
