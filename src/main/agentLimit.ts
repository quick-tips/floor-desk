// Usage limits and quotas an agent stops on, read from its error, so an analysis can say when the
// agent may go on and, for agy, offer to go on with models that still have quota.

import { usageLimit } from "@dawnlit/agent-harness";
import type { AgentLimit } from "../shared/types";

/** agy: "Third-party quota reached. Please switch to Gemini models … Resets in 4h52m34s." */
const QUOTA = /\bquota (?:reached|exceeded|exhausted)\b|\bRESOURCE_EXHAUSTED\b/i
/** agy's Claude and GPT models share one quota, apart from Gemini's. */
const THIRD_PARTY = /\bthird[- ]party quota\b/i
/** "Resets in 4h52m34s", "resets in 2d 3h". */
const RESETS_IN = /\bresets in\s*((?:\d+\s*[dhms]\s*)+)/i
const UNIT_MS: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }
/** What usageLimit assumes when Claude's error names no reset: then there is no time to show. */
const CLAUDE_UNNAMED_RESET_MS = 15 * 60_000

/** The limit `error` reports, said at `at` (epoch ms), or null when it is some other failure. */
export function agentLimit(error: string, at: number = Date.now()): AgentLimit | null {
  if (QUOTA.test(error)) {
    const after = resetsIn(error)
    return {
      ...(after !== null ? { resetsAt: new Date(at + after).toISOString() } : {}),
      ...(THIRD_PARTY.test(error) ? { thirdParty: true } : {})
    }
  }
  const claude = usageLimit(error, at)
  if (!claude) return null
  return claude.until - at === CLAUDE_UNNAMED_RESET_MS
    ? {}
    : { resetsAt: new Date(claude.until).toISOString() }
}

/** How long "Resets in …" says, in ms, or null when the error does not say. */
function resetsIn(error: string): number | null {
  const m = RESETS_IN.exec(error)
  if (!m) return null
  let ms = 0
  for (const [, n, unit] of m[1].matchAll(/(\d+)\s*([dhms])/gi)) {
    ms += Number(n) * UNIT_MS[unit.toLowerCase()]
  }
  return ms
}
