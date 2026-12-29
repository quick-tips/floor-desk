// Antigravity CLI (agy) support: command line, permission settings and stream-json conversion.
//
// `agy --print= --input-format stream-json --output-format stream-json` reads the user message as
// one NDJSON line on stdin and prints its steps as stream-json, which agent-harness's
// agyStreamReader reads (as LitPath's does). agyConverter turns its events into the Claude Code
// stream-json shapes the app already stores and renders (see convert.ts).

import { promises as fsp } from "fs";
import { join } from "path";
import {
  type AgentToolCall,
  type AgyChoice,
  agyOrchestrator,
  type AgyOrchestratorRoles,
  agyRule,
  agyStreamReader,
  resolveAgyChoice
} from "@dawnlit/agent-harness";
import type { AnalysisMeta, Settings } from "../shared/types";
import { agents } from "./agents";
import { StreamConverter } from "./convert";
import { AGY_MCP_PLUGIN, AGY_MCP_SERVER, MCP_SERVER } from "./mcp/names";

/** agy reads its rules from AGENTS.md; it truncates a rule file above this size. */
export const AGY_RULE_FILE_LIMIT = 24_000

/** The models an analysis' Orchestrator plans and works with: its own, else Settings'. */
export const agyRoles = (
  meta: AnalysisMeta,
  settings: Settings
): Required<AgyOrchestratorRoles> => ({
  planner: meta.agyPlanner || settings.agyPlanner,
  executor: meta.agyExecutor || settings.agyExecutor
})

/**
 * The model and effort an analysis runs with: its own, else Settings'. agy lists which levels each
 * model takes (cached): a level it does not take is dropped, and a model that must be run at one gets
 * its default rather than being refused.
 */
export async function agyChoice(meta: AnalysisMeta, settings: Settings): Promise<AgyChoice> {
  const model = meta.model || settings.agyModel
  const effort = meta.effort || settings.agyEffort
  const models = model || effort ? await (await agents()).models('agy').catch(() => []) : []
  return resolveAgyChoice(model, effort, models)
}

/** Session-only agy settings (`--settings <file>`): permission rules and model roles for this analysis. */
export function agySessionSettings(
  /** The folders holding dumps: the analysis' own, and those the agent may read beside it. */
  dumpFolders: string[],
  allow: string[],
  deny: string[],
  roles: { planner: string; executor: string }
): Record<string, unknown> {
  return {
    ...agyOrchestrator(roles),
    permissions: {
      // the app's own tools: a headless run calls an MCP tool only with a rule allowing it
      allow: [...allow.filter((r) => r.trim()), agyRule.mcp(AGY_MCP_SERVER, '*')],
      // dumps are evidence: never written to, whatever the user's rules say (a rule for each
      // spelling of a path, as agy matches rules against the path as the disk spells it)
      deny: [...deny.filter((r) => r.trim()), ...dumpFolders.flatMap((f) => agyRule.writeIn(f))]
    }
  }
}

/** The command line for one turn. `model` and `effort` are as agyChoice gives them. */
export function agyArgs(opts: {
  /** The dump, which the agent may read. */
  dumpPath?: string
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
    ...(opts.dumpPath ? ['--add-dir', opts.dumpPath] : []),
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
export function agyConverter(
  /** Shown as the model when agy uses its configured default (init omits it then). */
  modelHint: string,
  /** Skill installed in the workspace (agy's init does not list skills). */
  skills: string[]
): StreamConverter {
  return new StreamConverter(agyStreamReader(), {
    modelHint: modelHint || 'agy default model',
    skills,
    // agy numbers its steps through the conversation
    idOf: (step, sessionId) => `agy-${sessionId}-${step}`,
    toolName
  })
}
