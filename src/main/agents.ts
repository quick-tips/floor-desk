// The agent CLIs on this computer (Claude Code, agy and Codex): where each is, its version, sign-in,
// usage and models, through @dawnlit/agent-harness, which LitPath shares.

import { type AgentHarness, createAgentHarness } from '@dawnlit/agent-harness'
import { cachedSettings, getSettings } from './settings'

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
