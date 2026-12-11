// A run of agy or Codex, read by its agent-harness reader into the harness's events, converted to
// the Claude Code stream-json shapes the app already stores and renders (system/init, assistant
// text + tool_use, user tool_result, result, stream_event). Claude Code's own output is in them
// already.

import { randomUUID } from 'crypto'
import type { AgentEvent, AgentStreamReader, AgentToolCall } from '@dawnlit/agent-harness'
import type { AnalysisEvent } from '../shared/types'

export interface ConvertOptions {
  /** Shown as the model when the agent's init does not name it (it runs its default model). */
  modelHint: string
  /** The skill installed in the workspace: neither agy's init nor Codex's lists skills. */
  skills: string[]
  /** An id for one of the run's steps, unique within the analysis. */
  idOf(step: string, sessionId: string): string
  /** A tool call as the transcript names it: an app tool by its Claude Code name (mcp__rla__…). */
  toolName(call: AgentToolCall): { name: string; input: unknown }
}

/** Converts one run's output. Create one per process. */
export class StreamConverter {
  private responses = 0
  private readonly startedAt = Date.now()

  constructor(
    private readonly reader: AgentStreamReader,
    private readonly opts: ConvertOptions
  ) {}

  /** The events one line of the agent's stdout holds (none for a line that is not one of its events). */
  convert(line: string): AnalysisEvent[] {
    return this.reader.read(line).flatMap((e) => this.event(e))
  }

  private id(step: string): string {
    return this.opts.idOf(step, this.reader.sessionId)
  }

  private event(e: AgentEvent): AnalysisEvent[] {
    switch (e.type) {
      case 'init':
        return [
          {
            type: 'system',
            subtype: 'init',
            uuid: randomUUID(),
            model: e.model || this.opts.modelHint,
            session_id: e.sessionId,
            skills: this.opts.skills,
            tools: e.tools,
            cwd: e.cwd
          }
        ]
      case 'delta':
        // the transcript streams replies' text alone
        if (e.block !== 'text') return []
        return [
          // the first delta of a reply opens its block
          ...(e.text === e.delta
            ? [liveEvent({ type: 'content_block_start', content_block: { type: 'text' } })]
            : []),
          liveEvent({ type: 'content_block_delta', delta: { type: 'text_delta', text: e.delta } })
        ]
      case 'text':
        this.responses++
        if (!e.text.trim()) return []
        return [
          {
            type: 'assistant',
            uuid: randomUUID(),
            message: {
              id: this.id(e.id),
              role: 'assistant',
              content: [{ type: 'text', text: e.text }]
            },
            usage: e.usage
          }
        ]
      case 'thinking':
        // the transcript shows no thinking
        return []
      case 'tool-call':
        return [
          {
            type: 'assistant',
            uuid: randomUUID(),
            message: {
              id: `${this.id(e.call.id)}-call`,
              role: 'assistant',
              content: [
                {
                  type: 'tool_use',
                  id: this.id(e.call.id),
                  ...this.opts.toolName(e.call)
                }
              ]
            }
          }
        ]
      case 'tool-result':
        return [
          {
            type: 'user',
            uuid: randomUUID(),
            message: {
              role: 'user',
              content: [
                {
                  type: 'tool_result',
                  tool_use_id: this.id(e.call.id),
                  content: e.output,
                  is_error: e.isError
                }
              ]
            }
          }
        ]
      case 'result': {
        const r = e.result
        const status = r.status ?? 'ERROR'
        return [
          {
            type: 'result',
            uuid: randomUUID(),
            subtype: r.ok ? 'success' : status.toLowerCase(),
            is_error: !r.ok,
            result: r.ok ? r.response : r.error || r.response || status,
            // agy and Codex report totals for the whole conversation; the app counts per run
            duration_ms: Date.now() - this.startedAt,
            num_turns: this.responses,
            session_id: r.sessionId,
            usage: r.usage,
            // neither reports a cost
            cost_unknown: true
          }
        ]
      }
    }
  }
}

function liveEvent(event: Record<string, unknown>): AnalysisEvent {
  return { type: 'stream_event', event }
}
