// The agent CLIs on this computer (Claude Code and agy): where each is, its version, sign-in, usage and
// models, through @dawnlit/agent-harness, which Patchbay shares.

import { type AgentHarness, createAgentHarness } from "@dawnlit/agent-harness";
import { cachedSettings, getSettings } from "./settings";

/** A path set in Settings wins; empty finds the one installed. */
const harness = createAgentHarness({
  executable: (id) => {
    const s = cachedSettings()
    return (id === 'claude' ? s?.claudePath : s?.agyPath) || undefined
  }
})

/** The harness, once Settings are loaded so a path set there is the one used. */
export async function agents(): Promise<AgentHarness> {
  await getSettings()
  return harness
}
