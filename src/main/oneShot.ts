// One prompt, one reply: runs an analysis' own agent CLI (Claude Code, agy or Codex) once, outside
// the analysis session and without tools, so the conversation is not touched. Report translations
// (translate.ts) and ticket descriptions (ticketRewrite.ts) are written this way.

import type { ChildProcessWithoutNullStreams } from 'child_process'
import { promises as fsp } from 'fs'
import { join } from 'path'
import {
  type AgentEvent,
  type AgentStreamReader,
  agyOrchestrator,
  agyRule,
  agyStreamReader,
  claudeStreamReader,
  codexStreamReader,
  killTree,
  spawnAgent
} from '@dawnlit/agent-harness'
import { agentKindOf, type AnalysisMeta } from '../shared/types'
import { executableOf } from './agents'
import { agyArgs, agyChoice, agyInput, agyRoles } from './agy'
import { codexArgs } from './codex'
import { DEFAULT_AGY_DENY, getSettings } from './settings'
import { readLines, writeJson } from './util'

export interface OneShot {
  /** The analysis whose agent and model do it. */
  meta: AnalysisMeta
  /** The system prompt. */
  role: string
  prompt: string
  /**
   * A folder to run the agent in, away from the workspace's skill and AGENTS.md. Emptied first and
   * deleted afterwards.
   */
  cwd: string
  /** Aborting it stops the agent. */
  signal: AbortSignal
  /** The whole text received so far (throttled). */
  onText: (text: string) => void
}

/** A reply wrapped in one code fence is unwrapped. */
function unfenced(text: string): string {
  const t = text.trim()
  const m = /^```(?:markdown|md|text|txt)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(t)
  return (m ? m[1] : t).trim()
}

interface Launch {
  exe: string
  args: string[]
  input: string
  /** Reads the agent's stdout, whichever agent it is, into the same events. */
  reader: AgentStreamReader
  /** Why a run that gave no result ended, as the agent said it on stdout; empty when it did not. */
  failure?: () => string
}

async function launchFor({ meta, role, prompt, cwd }: OneShot): Promise<Launch> {
  const settings = await getSettings()
  const kind = agentKindOf(meta.agent)
  const exe = await executableOf(kind)
  if (kind === 'codex') {
    // Codex reads the role from AGENTS.md; a read-only sandbox and no MCP server leave it no tools
    // that change anything, and the one-shot session is not kept
    await fsp.writeFile(join(cwd, 'AGENTS.md'), role, 'utf8')
    const args = codexArgs({
      sandbox: 'read-only',
      model: meta.model || settings.codexModel,
      // as Claude Code's: the model's own effort is enough for these
      effort: '',
      ephemeral: true
    })
    const reader = codexStreamReader()
    return { exe, args, input: prompt, reader, failure: () => reader.error }
  }
  if (kind === 'agy') {
    await fsp.writeFile(join(cwd, 'AGENTS.md'), role, 'utf8')
    const settingsFile = join(cwd, 'agy-settings.json')
    await writeJson(settingsFile, {
      // the analysis' own roles, like its model: one moved to Gemini models stays on them
      ...agyOrchestrator(agyRoles(meta, settings)),
      permissions: {
        allow: [],
        deny: [...DEFAULT_AGY_DENY, agyRule.command(), agyRule.writeFile()]
      }
    })
    const args = agyArgs({ settingsFile, ...(await agyChoice(meta, settings)) })
    return { exe, args, input: agyInput(prompt), reader: agyStreamReader() }
  }
  const systemFile = join(cwd, 'system-prompt.md')
  await fsp.writeFile(systemFile, role, 'utf8')
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--setting-sources',
    'project',
    // no tools are allowed: anything the model tries is refused
    '--permission-mode',
    'dontAsk',
    '--system-prompt-file',
    systemFile
  ]
  const model = meta.model || settings.model
  if (model) args.push('--model', model)
  return { exe, args, input: prompt, reader: claudeStreamReader() }
}

/** Runs the prompt and resolves with the reply. Rejects when it fails or `signal` is aborted. */
export async function runOneShot(opts: OneShot): Promise<string> {
  const { cwd, signal, onText } = opts
  await fsp.rm(cwd, { recursive: true, force: true })
  await fsp.mkdir(cwd, { recursive: true })
  const launch = await launchFor(opts)
  signal.throwIfAborted()

  return new Promise<string>((resolve, reject) => {
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawnAgent(launch.exe, launch.args, { cwd })
    } catch (e) {
      reject(e)
      return
    }
    const stop = (): void => killTree(proc)
    signal.addEventListener('abort', stop, { once: true })
    let text = ''
    let stderr = ''
    let result: { text: string; isError: boolean } | null = null
    let lastAssistant = ''
    let lastSent = 0
    let timer: NodeJS.Timeout | null = null

    const sendText = (): void => {
      timer = null
      lastSent = Date.now()
      onText(text)
    }
    const queueText = (): void => {
      if (timer) return
      timer = setTimeout(sendText, Math.max(0, 150 - (Date.now() - lastSent)))
    }

    const onEvent = (evt: AgentEvent): void => {
      if (evt.type === 'delta' && evt.block === 'text') {
        // the newest text block so far: the reply, after any preamble
        text = evt.text
        queueText()
      } else if (evt.type === 'text' && evt.text.trim()) {
        lastAssistant = evt.text
        text = evt.text
        queueText()
      } else if (evt.type === 'result') {
        const r = evt.result
        result = {
          text: r.ok ? r.response : r.error || r.response || r.status || '',
          isError: !r.ok
        }
      }
    }

    proc.on('error', (e) => reject(new Error(`could not start ${launch.exe}: ${e.message}`)))
    readLines(proc.stdout, (line) => launch.reader.read(line).forEach(onEvent))
    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (c: string) => (stderr = (stderr + c).slice(-4000)))
    proc.stdin.on('error', () => undefined)
    proc.stdin.end(launch.input, 'utf8')

    proc.on('close', (code) => {
      if (timer) clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      const r = result as { text: string; isError: boolean } | null
      if (signal.aborted) return reject(new Error('cancelled'))
      if (!r)
        return reject(
          new Error(launch.failure?.() || stderr.trim() || `the agent exited with code ${code}`)
        )
      if (r.isError)
        return reject(new Error(r.text || stderr.trim() || 'the agent reported an error'))
      const reply = (r.text.trim() ? r.text : lastAssistant).trim()
      if (!reply) return reject(new Error('the agent returned no text'))
      resolve(unfenced(reply))
    })
  }).finally(() => fsp.rm(cwd, { recursive: true, force: true }).catch(() => undefined))
}
