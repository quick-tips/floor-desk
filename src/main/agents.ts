// The agent CLIs on this computer (Claude Code, agy and Codex): where each is, its version, sign-in,
// usage and models, through @dawnlit/agent-harness, which LitPath shares.

import {
  type AgentHarness,
  AGY_NOT_INSTALLED,
  CLAUDE_NOT_INSTALLED,
  CODEX_NOT_INSTALLED,
  createAgentHarness
} from "@dawnlit/agent-harness";
import { statSync } from "fs";
import { AGENT_KINDS, type AgentKind } from "../shared/types";
import { cachedSettings, getSettings } from "./settings";

/** A path set in Settings wins; empty finds the one installed. */
const harness = createAgentHarness({
  executable: (id) => {
    const s = cachedSettings()
    const set = { claude: s?.claudePath, agy: s?.agyPath, codex: s?.codexPath }[id]
    return set || undefined
  }
})

/** The harness, once Settings are loaded so a path set there is the one used. */
export async function agents(): Promise<AgentHarness> {
  await getSettings()
  return harness
}

/** What each agent says when it is not installed. */
const NOT_INSTALLED: Record<AgentKind, string> = {
  claude: CLAUDE_NOT_INSTALLED,
  agy: AGY_NOT_INSTALLED,
  codex: CODEX_NOT_INSTALLED
}

/** Where an agent's CLI is; throws, saying where it was looked for, when it is not installed. */
export async function executableOf(kind: AgentKind): Promise<string> {
  const exe = (await agents()).locate(kind)
  if (!exe) throw new Error(NOT_INSTALLED[kind])
  return exe
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * The agents a run could start, in the pickers' order: those whose CLI is here (the one Settings
 * names, else the one installed). Only looks for the files; it doesn't run them.
 */
export async function installedAgents(): Promise<AgentKind[]> {
  const h = await agents()
  return AGENT_KINDS.filter((kind) => {
    const exe = h.locate(kind)
    return !!exe && isFile(exe)
  })
}
