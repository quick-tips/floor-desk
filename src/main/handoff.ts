// What a new session of the other agent reads when it takes an analysis over: the conversation so
// far, from the analysis' events, as Markdown. Sessions do not move between agents, so this is how
// the work done so far reaches the next one (with the files in the workspace).

import type { AnalysisEvent, AnalysisMeta } from "../shared/types";

/** Written to the workspace, where the agent taking over reads it. */
export const HANDOFF_FILE = 'handoff.md'

/** A tool's input is cut to this many characters, its result to a head and a tail. */
const INPUT_CHARS = 800
const RESULT_HEAD = 1200
const RESULT_TAIL = 300

/** What the agent taking over is told; `before` names the agent and model it takes over from. */
export const handoffPrompt = (before: string): string =>
  `You are taking this analysis over from another agent (${before}), in a new session: its session ended before it finished. Read ${HANDOFF_FILE} in the working directory first: the conversation so far, with each tool it called and the result (shortened). Then continue the analysis from where it left off, and answer the user's last message if it had not. Build on what it found instead of starting over, and repeat a step only when you need a result the handoff does not show. Files it wrote are in the working directory; report.md, if there, is its latest report. When you reach a conclusion, write report.md and call record_findings as the rules say.`

/** The conversation so far, oldest first. `before` names the agent and model it ran on last. */
export function handoffMarkdown(
  meta: AnalysisMeta,
  events: AnalysisEvent[],
  before: string
): string {
  const ended =
    meta.status === 'error'
      ? `ended with an error: ${meta.error ?? 'unknown'}`
      : 'was stopped before it finished (by the user, or the app closed)'
  const out = [
    `# Handoff: ${meta.title}`,
    '',
    `Dump ${meta.dumpName}. The analysis ran on ${before} last; its session ${ended}.`,
    ...(meta.extraDumps?.length
      ? [`Other dumps it read: ${meta.extraDumps.map((d) => `${d.name} (${d.path})`).join('; ')}.`]
      : []),
    '',
    "Below is everything that happened, oldest first: the user's messages, the agent's replies, and each tool it called with its input (→) and result (←). Long inputs and results are shortened; … marks a cut. Tool names are the earlier agent's own. Files it wrote are in the working directory.",
    ''
  ]
  /** Tool names by call id, to name each result. */
  const tools = new Map<string, string>()
  for (const e of events) {
    switch (e.type) {
      case 'app_user':
        out.push(
          ...(e.continued
            ? [
                `_Continued${e.with ? ` with ${e.with}` : ''}: the app asked the agent to carry on._`
              ]
            : ['## The user', '', String(e.text)]),
          ''
        )
        break
      case 'app_error':
        out.push(`**Error:** ${e.text}`, '')
        break
      case 'system':
        if (e.subtype === 'init') out.push(`_Session started: ${e.model ?? 'unknown model'}._`, '')
        break
      case 'assistant':
        for (const b of e.message?.content ?? []) {
          if (b.type === 'text' && String(b.text ?? '').trim()) {
            out.push('## The agent', '', String(b.text), '')
          } else if (b.type === 'tool_use') {
            tools.set(b.id, b.name)
            out.push(
              `→ **${b.name}** ${fenced(cut(JSON.stringify(b.input ?? {}), INPUT_CHARS))}`,
              ''
            )
          }
        }
        break
      case 'user': {
        const content = e.message?.content
        for (const b of Array.isArray(content) ? content : []) {
          if (b.type === 'tool_result') {
            const name = tools.get(b.tool_use_id) ?? 'tool'
            const text = cut(resultText(b.content), RESULT_HEAD, RESULT_TAIL)
            out.push(`← ${name}${b.is_error ? ' (error)' : ''}`, fenced(text), '')
          } else if (
            b.type === 'text' &&
            String(b.text).startsWith('Base directory for this skill')
          ) {
            out.push('_The skill instructions were loaded._', '')
          }
        }
        break
      }
      case 'result':
        out.push(
          e.is_error
            ? `**Turn ended with an error:** ${typeof e.result === 'string' ? e.result : e.subtype}`
            : '_Turn finished._',
          ''
        )
        break
    }
  }
  return out.join('\n')
}

/** A tool result's text; images are only noted. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((c) => (c?.type === 'text' ? String(c.text ?? '') : c?.type === 'image' ? '[image]' : ''))
    .filter(Boolean)
    .join('\n')
}

/** `text` with at most `head` characters from its start and `tail` from its end. */
function cut(text: string, head: number, tail = 0): string {
  if (text.length <= head + tail + 80) return text
  const kept = text.slice(0, head) + `\n… ${text.length - head - tail} characters cut …\n`
  return tail ? kept + text.slice(-tail) : kept
}

/** `text` in a code fence longer than any run of backticks inside it. */
function fenced(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `\n${fence}\n${text}\n${fence}`
}
