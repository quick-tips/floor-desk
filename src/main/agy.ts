// Antigravity CLI (agy) support: command line, permission settings and stream-json conversion.
//
// `agy --print= --input-format stream-json --output-format stream-json` reads the user message as
// one NDJSON line on stdin and prints:
//   {"event":"init","conversation_id":…,"init":{"model","cwd","tools","permission_mode"}}
//   {"event":"step_update","step_update":{"step_index","state":"ACTIVE"|"DONE"|"ERROR","step_type",
//     "text_delta"?,"tool_name"?,"tool_info"?:{"name","parameters","output"?,"error"?},"usage"?}}
//   {"event":"result","result":{"conversation_id","status":"SUCCESS"|…,"response","error"?,…}}
// The converter below turns these into the Claude Code stream-json shapes the app already stores
// and renders (system/init, assistant text + tool_use, user tool_result, result, stream_event).

import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { realpathSync } from 'fs'
import type { AgentModel, AnalysisEvent } from '../shared/types'

/** agy reads its rules from AGENTS.md; it truncates a rule file above this size. */
export const AGY_RULE_FILE_LIMIT = 24_000

let modelsCache: { path: string; models: AgentModel[] } | null = null

/** Models offered by `agy models` ("id<TAB>label" lines). */
export function agyModels(
  agyPath: string,
  refresh = false
): Promise<{ models: AgentModel[]; error?: string }> {
  if (!refresh && modelsCache?.path === agyPath)
    return Promise.resolve({ models: modelsCache.models })
  return new Promise((resolve) => {
    execFile(
      agyPath,
      ['models'],
      { windowsHide: true, timeout: 60000, shell: /\.(cmd|bat)$/i.test(agyPath) },
      (err, stdout, stderr) => {
        const models = String(stdout)
          .split(/\r?\n/)
          .map((l) => l.split('\t'))
          .filter((p) => p.length >= 2 && p[0].trim())
          .map(([id, label]) => ({ id: id.trim(), label: label.trim() || id.trim() }))
        if (models.length) modelsCache = { path: agyPath, models }
        resolve({
          models,
          error: models.length
            ? undefined
            : String(stderr || err?.message || 'agy listed no models').trim()
        })
      }
    )
  })
}

/** Long Windows path (agy matches permission rules against resolved paths, not 8.3 names). */
function resolved(p: string): string {
  try {
    return realpathSync.native(p)
  } catch {
    return p
  }
}

/** Session-only agy settings (`--settings <file>`): permission rules for this analysis. */
export function agySessionSettings(
  dumpPath: string,
  allow: string[],
  deny: string[]
): Record<string, unknown> {
  const dump = resolved(dumpPath).replace(/[\\/]+$/, '')
  const sep = process.platform === 'win32' ? '\\' : '/'
  return {
    permissions: {
      allow: allow.filter((r) => r.trim()),
      // the dump is evidence: never written to, whatever the user's rules say
      deny: [...deny.filter((r) => r.trim()), `write_file(${dump}${sep})`]
    }
  }
}

export function agyArgs(opts: {
  dumpPath: string
  settingsFile: string
  model: string
  effort: string
  conversationId?: string
}): string[] {
  const args = [
    // print mode with the message on stdin (an empty --print value, the prompt comes from stdin)
    '--print=',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--add-dir',
    opts.dumpPath,
    '--settings',
    opts.settingsFile
  ]
  if (opts.model) args.push('--model', opts.model)
  if (opts.effort) args.push('--effort', opts.effort)
  if (opts.conversationId) args.push('--conversation', opts.conversationId)
  return args
}

/** The user message as agy's stream-json input (one NDJSON line). */
export function agyInput(text: string): string {
  return JSON.stringify({ event: 'user', message: { content: text } }) + '\n'
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

/** Converts one agy run's events. Create one per process. */
export class AgyConverter {
  private conversationId = ''
  private texts = new Map<number, string>()
  private toolsStarted = new Set<number>()
  private responses = 0
  private readonly startedAt = Date.now()

  constructor(
    /** Shown as the model when agy uses its configured default (init omits it then). */
    private readonly modelHint: string,
    /** Skills installed in the workspace (agy's init does not list skills). */
    private readonly skills: string[]
  ) {}

  convert(raw: Json): AnalysisEvent[] {
    if (!raw || typeof raw !== 'object') return []
    switch (raw.event) {
      case 'init':
        return this.init(raw)
      case 'step_update':
        return this.step(raw.step_update ?? {})
      case 'result':
        return [this.result(raw.result ?? {})]
      default:
        return []
    }
  }

  private id(step: number): string {
    return `agy-${this.conversationId}-${step}`
  }

  private init(raw: Json): AnalysisEvent[] {
    this.conversationId = String(raw.conversation_id ?? '')
    const init = raw.init ?? {}
    return [
      {
        type: 'system',
        subtype: 'init',
        uuid: randomUUID(),
        model: init.model || this.modelHint || 'agy default model',
        session_id: this.conversationId,
        skills: this.skills,
        tools: init.tools,
        cwd: init.cwd
      }
    ]
  }

  private step(s: Json): AnalysisEvent[] {
    const idx = Number(s.step_index)
    if (!Number.isFinite(idx)) return []
    if (s.conversation_id && !this.conversationId) this.conversationId = String(s.conversation_id)
    const done = s.state && s.state !== 'ACTIVE'
    if (s.step_type === 'agent_response') return this.response(idx, s, done)
    if (s.step_type === 'tool') return this.tool(idx, s, done)
    return [] // user_input, system_message, checkpoint, …
  }

  private response(idx: number, s: Json, done: boolean): AnalysisEvent[] {
    const out: AnalysisEvent[] = []
    const delta = typeof s.text_delta === 'string' ? s.text_delta : ''
    const before = this.texts.get(idx)
    if (delta) {
      if (before === undefined && !done) {
        out.push(liveEvent({ type: 'content_block_start', content_block: { type: 'text' } }))
      }
      this.texts.set(idx, (before ?? '') + delta)
      if (!done) {
        out.push(
          liveEvent({ type: 'content_block_delta', delta: { type: 'text_delta', text: delta } })
        )
      }
    }
    if (done) {
      this.responses++
      const text = this.texts.get(idx) ?? ''
      this.texts.delete(idx)
      if (text.trim()) {
        out.push({
          type: 'assistant',
          uuid: randomUUID(),
          message: { id: this.id(idx), role: 'assistant', content: [{ type: 'text', text }] },
          usage: s.usage
        })
      }
    }
    return out
  }

  private tool(idx: number, s: Json, done: boolean): AnalysisEvent[] {
    const out: AnalysisEvent[] = []
    const info = s.tool_info ?? {}
    const name = String(info.name ?? s.tool_name ?? 'tool')
    if (!this.toolsStarted.has(idx)) {
      this.toolsStarted.add(idx)
      out.push({
        type: 'assistant',
        uuid: randomUUID(),
        message: {
          id: `${this.id(idx)}-call`,
          role: 'assistant',
          content: [{ type: 'tool_use', id: this.id(idx), name, input: info.parameters ?? {} }]
        }
      })
    }
    if (done) {
      const err = info.error
      const text = err
        ? [err.type, err.message].filter(Boolean).join(': ')
        : typeof info.output === 'string'
          ? info.output
          : info.output === undefined
            ? ''
            : JSON.stringify(info.output, null, 2)
      out.push({
        type: 'user',
        uuid: randomUUID(),
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: this.id(idx),
              content: text,
              is_error: s.state === 'ERROR' || !!err
            }
          ]
        }
      })
    }
    return out
  }

  private result(r: Json): AnalysisEvent {
    const status = String(r.status ?? 'ERROR')
    const ok = status === 'SUCCESS'
    const error = typeof r.error === 'string' ? r.error : r.error?.message
    return {
      type: 'result',
      uuid: randomUUID(),
      subtype: ok ? 'success' : status.toLowerCase(),
      is_error: !ok,
      result: ok ? String(r.response ?? '') : String(error || r.response || status),
      // agy reports totals for the whole conversation; the app counts per run
      duration_ms: Date.now() - this.startedAt,
      num_turns: this.responses,
      session_id: String(r.conversation_id ?? this.conversationId),
      usage: r.usage,
      // agy reports no cost
      cost_unknown: true
    }
  }
}

function liveEvent(event: Json): AnalysisEvent {
  return { type: 'stream_event', event }
}
