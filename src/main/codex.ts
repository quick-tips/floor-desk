// Codex (OpenAI's Codex CLI) support: the command line of one turn and its events converted for the
// transcript. agent-harness knows the rest of Codex: where it is installed, its sign-in, plan usage
// and models (asked of `codex app-server`), the Windows sandbox its config sets up, and reading
// what a run prints (codexStreamReader).
//
// A turn is `codex exec --json` (`codex exec resume <thread> --json` for follow-ups), the message
// on stdin.

import { randomUUID } from "crypto";
import { codexConfig, type CodexStreamReader, codexWindowsSandbox } from "@dawnlit/agent-harness";
import { StreamConverter } from "./convert";
import { MCP_SERVER } from "./mcp/names";

/**
 * Codex reads AGENTS.md in the working directory as the project's instructions, up to this size
 * (its project_doc_max_bytes, 32 KiB): the app's longer prompts start with a pointer to the rest.
 */
export const CODEX_RULE_FILE_LIMIT = 32_000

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
    ...codexConfig({
      // headless: nothing can be approved, so nothing is asked; the sandbox holds the run in
      // instead (`exec resume` takes no --sandbox, so both are set as config)
      approval_policy: 'never',
      sandbox_mode: opts.sandbox,
      // without a Windows sandbox, exec refuses every command: the one the user's config sets up
      ...(process.platform === 'win32'
        ? { 'windows.sandbox': codexWindowsSandbox() ?? 'unelevated' }
        : {}),
      ...(opts.mcpUrl
        ? {
            [`mcp_servers.${MCP_SERVER}.url`]: opts.mcpUrl,
            // the app's own tools, which would otherwise wait for an approval no one can give
            [`mcp_servers.${MCP_SERVER}.default_tools_approval_mode`]: 'approve'
          }
        : {})
    })
  ]
  if (opts.model) args.push('-m', opts.model)
  if (opts.effort) args.push(...codexConfig({ model_reasoning_effort: opts.effort }))
  if (opts.sessionId) args.push(opts.sessionId)
  // the message comes on stdin
  args.push('-')
  return args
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
