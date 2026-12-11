// Usage limits and quotas an agent stops on, read from its error, so an analysis can say when the
// agent may go on and, for agy, offer to go on with models that still have quota.

import { usageLimit } from '@dawnlit/agent-harness'
import type { AgentKind, AgentLimit } from '../shared/types'

/** agy: "Third-party quota reached. Please switch to Gemini models … Resets in 4h52m34s." */
const QUOTA = /\bquota (?:reached|exceeded|exhausted)\b|\bRESOURCE_EXHAUSTED\b/i
/** agy's Claude and GPT models share one quota, apart from Gemini's. */
const THIRD_PARTY = /\bthird[- ]party quota\b/i
/** "Resets in 4h52m34s", "resets in 2d 3h". */
const RESETS_IN = /\bresets in\s*((?:\d+\s*[dhms]\s*)+)/i
const UNIT_MS: Record<string, number> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }
/**
 * Codex: "You've hit your usage limit. Upgrade to Plus … or try again at 3:04 PM.", "… try again
 * later.", "Usage limit reached. …", a workspace out of credits or over its spend cap.
 */
const CODEX_LIMIT =
  /\bhit your usage limit\b|\breached your usage limit\b|\busage limit reached\b|\bout of credits\b|\bspend cap\b/i
/** "try again at 3:04 PM", "try again at Dec 11th, 2026 3:04 PM". */
const TRY_AGAIN_AT = /\btry again at\s+([^.\n]+)/i
/** "try again in 2 hours 5 minutes", "try again in 30s". */
const TRY_AGAIN_IN = /\btry again in\s+((?:\d+(?:\.\d+)?\s*[a-z]+[\s,]*(?:and\s+)?)+)/i
/** What usageLimit assumes when Claude's error names no reset: then there is no time to show. */
const CLAUDE_UNNAMED_RESET_MS = 15 * 60_000

/**
 * The limit `error` from `agent` reports, said at `at` (epoch ms), or null when it is some other
 * failure. Codex's and Claude Code's say "usage limit" alike, so each is read by its own rules.
 */
export function agentLimit(
  error: string,
  at: number = Date.now(),
  agent: AgentKind = 'claude'
): AgentLimit | null {
  if (agent === 'codex') {
    if (!CODEX_LIMIT.test(error)) return null
    const until = codexReset(error, at)
    return until !== null ? { resetsAt: new Date(until).toISOString() } : {}
  }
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

const DURATION_MS: [RegExp, number][] = [
  [/^d(ays?)?$/, UNIT_MS.d],
  [/^h((ou)?rs?)?$/, UNIT_MS.h],
  [/^m(in(ute)?s?)?$/, UNIT_MS.m],
  [/^s(ec(ond)?s?)?$/, UNIT_MS.s]
]

/** When Codex's error says its limit lifts (epoch ms), or null when it does not say. */
function codexReset(error: string, at: number): number | null {
  const inText = TRY_AGAIN_IN.exec(error)?.[1]
  if (inText) {
    let ms = 0
    for (const [, n, unit] of inText.matchAll(/(\d+(?:\.\d+)?)\s*([a-z]+)/gi)) {
      const per = DURATION_MS.find(([re]) => re.test(unit.toLowerCase()))?.[1]
      if (per) ms += Number(n) * per
    }
    if (ms > 0) return at + ms
  }
  const atText = TRY_AGAIN_AT.exec(error)?.[1]?.trim()
  if (!atText) return null
  // a time alone is this computer's, today, or tomorrow once it has passed
  const time = /^(\d{1,2}):(\d{2})\s*([ap]\.?m\.?)?$/i.exec(atText)
  if (time) {
    let hour = Number(time[1]) % 24
    const pm = time[3]?.toLowerCase().startsWith('p')
    if (time[3]) hour = (hour % 12) + (pm ? 12 : 0)
    const d = new Date(at)
    d.setHours(hour, Number(time[2]), 0, 0)
    if (d.getTime() <= at) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  // "Dec 11th, 2026 3:04 PM": without the ordinal, a date Date reads
  const parsed = Date.parse(atText.replace(/(\d+)(st|nd|rd|th)\b/gi, '$1'))
  return Number.isNaN(parsed) ? null : parsed
}
