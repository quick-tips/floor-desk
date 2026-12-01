// Antigravity CLI (agy) support: command line, permission settings and stream-json conversion.
//
// `agy --print= --input-format stream-json --output-format stream-json` reads the user message as
// one NDJSON line on stdin and prints its steps as stream-json, which agent-harness's
// agyStreamReader reads (as Patchbay's does). The converter below turns its events into the
// Claude Code stream-json shapes the app already stores and renders (system/init, assistant
// text + tool_use, user tool_result, result, stream_event).

import { randomUUID } from "crypto";
import { promises as fsp } from "fs";
import { join } from "path";
import { type AgentEvent, type AgentToolCall, agyOrchestrator, agyRule, agyStreamReader } from "@dawnlit/agent-harness";
import type { AnalysisEvent } from "../shared/types";
import { AGY_MCP_PLUGIN, AGY_MCP_SERVER, MCP_SERVER } from "./mcp/names";

/** agy reads its rules from AGENTS.md; it truncates a rule file above this size. */
export const AGY_RULE_FILE_LIMIT = 24_000

/** Session-only agy settings (`--settings <file>`): permission rules and model roles for this analysis. */
export function agySessionSettings(
  dumpPath: string,
  allow: string[],
  deny: string[],
  roles: { planner: string; executor: string }
): Record<string, unknown> {
  return {
    ...agyOrchestrator(roles),
    permissions: {
      // the app's own tools: a headless run calls an MCP tool only with a rule allowing it
      allow: [...allow.filter((r) => r.trim()), agyRule.mcp(AGY_MCP_SERVER, '*')],
      // the dump is evidence: never written to, whatever the user's rules say (a rule for each
      // spelling of its path, as agy matches rules against the path as the disk spells it)
      deny: [...deny.filter((r) => r.trim()), ...agyRule.writeIn(dumpPath)]
    }
  }
}

/** The command line for one turn. `model` and `effort` are as resolveAgyChoice gives them. */
export function agyArgs(opts: {
  dumpPath: string
  settingsFile: string
  model: string
  effort: string
  conversationId?: string
}): string[] {
  const { model, effort } = opts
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
  if (model) args.push('--model', model)
  if (effort) args.push('--effort', effort)
  if (opts.conversationId) args.push('--conversation', opts.conversationId)
  return args
}

/**
 * agy has no flag for an MCP server: a plugin in the workspace hands it the app's server, at this
 * run's URL. agy names the server `<plugin>_<server>` (AGY_MCP_SERVER).
 */
export async function writeAgyPlugin(workspace: string, url: string): Promise<void> {
  const dir = join(workspace, '.agents', 'plugins', AGY_MCP_PLUGIN)
  await fsp.mkdir(dir, { recursive: true })
  await fsp.writeFile(join(dir, 'plugin.json'), JSON.stringify({ name: AGY_MCP_PLUGIN }), 'utf8')
  await fsp.writeFile(
    join(dir, 'mcp_config.json'),
    JSON.stringify({ mcpServers: { [MCP_SERVER]: { serverUrl: url } } }),
    'utf8'
  )
}

/** A tool call as the transcript names it: an app tool by its Claude Code name (mcp__rla__…). */
function toolName(call: AgentToolCall): { name: string; input: unknown } {
  const m = call.mcp
  if (!m) return { name: call.name, input: call.input }
  const server = m.server === AGY_MCP_SERVER ? MCP_SERVER : m.server
  return { name: `mcp__${server}__${m.tool}`, input: m.args }
}

/** The user message as agy's stream-json input (one NDJSON line). */
export function agyInput(text: string): string {
  return JSON.stringify({ event: 'user', message: { content: text } }) + '\n'
}

/** Converts one agy run's output. Create one per process. */
export class AgyConverter {
  private readonly reader = agyStreamReader()
  private responses = 0
  private readonly startedAt = Date.now()

  constructor(
    /** Shown as the model when agy uses its configured default (init omits it then). */
    private readonly modelHint: string,
    /** Skill installed in the workspace (agy's init does not list skills). */
    private readonly skills: string[]
  ) {}

  /** The events one line of agy's stdout holds (none for a line that is not one of its events). */
  convert(line: string): AnalysisEvent[] {
    return this.reader.read(line).flatMap((e) => this.event(e))
  }

  /** An id for agy's step, unique within the analysis. */
  private id(step: string): string {
    return `agy-${this.reader.sessionId}-${step}`
  }

  private event(e: AgentEvent): AnalysisEvent[] {
    switch (e.type) {
      case 'init':
        return [
          {
            type: 'system',
            subtype: 'init',
            uuid: randomUUID(),
            model: e.model || this.modelHint || 'agy default model',
            session_id: e.sessionId,
            skills: this.skills,
            tools: e.tools,
            cwd: e.cwd
          }
        ]
      case 'delta':
        // agy streams its replies' text alone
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
        // agy shows none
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
                  ...toolName(e.call)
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
            // agy reports totals for the whole conversation; the app counts per run
            duration_ms: Date.now() - this.startedAt,
            num_turns: this.responses,
            session_id: r.sessionId,
            usage: r.usage,
            // agy reports no cost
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
