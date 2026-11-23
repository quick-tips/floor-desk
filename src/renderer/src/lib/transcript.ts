import type { AnalysisEvent } from '../../../shared/types'

export interface ToolResult {
  text: string
  images: { mediaType: string; data: string }[]
  isError: boolean
}

export type TranscriptItem =
  | { kind: 'user'; key: string; text: string; ts: string }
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
      costUsd: number
      durationMs: number
      turns: number
      isError: boolean
      subtype: string
      text: string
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

  for (const e of events) {
    switch (e.type) {
      case 'app_user':
        items.push({ kind: 'user', key: key(), text: e.text, ts: e.ts })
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
          costUsd: Number(e.total_cost_usd) || 0,
          durationMs: Number(e.duration_ms) || 0,
          turns: Number(e.num_turns) || 0,
          isError: !!e.is_error,
          subtype: String(e.subtype ?? ''),
          text: typeof e.result === 'string' ? e.result : ''
        })
        break
    }
  }
  return items
}

/** One-line summary of a tool call for the collapsed row. */
export function toolSummary(name: string, input: Record<string, unknown>): string {
  const s = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '')
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return s('description') ? `${s('description')} — ${s('command')}` : s('command')
    case 'Read': {
      const extra = input.offset ? ` (from line ${input.offset})` : ''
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
      return Array.isArray(input.todos) ? `${input.todos.length} items` : ''
    default:
      return JSON.stringify(input).slice(0, 160)
  }
}
