// Robot logs downloaded for the phone: Download & analyze (the robot screen) and an event's logs
// (the Errors tab), the same as the window's (robotLogs.ts), with every log module the robot
// offers, and the question and message the window would give the agent.

import { randomBytes } from 'crypto'
import type { PhoneAnalyzeInput, PhoneJob, PhoneLogsInput } from '../../shared/phone'
import { robotLogsAnalysis, TEMPLATES } from '../../shared/templates'
import { type AutoAnalysis, normalizeReportLanguage } from '../../shared/types'
import { msToWall, wallMsOf } from '../../shared/vos'
import { downloadRobotLogs } from '../robotLogs'
import { getSettings } from '../settings'
import { mainEvents, nowIso } from '../util'
import * as vos from '../vos'

/** Jobs kept for the phone to list, newest first. */
const KEEP = 30
const jobs: PhoneJob[] = []

function update(job: PhoneJob, patch: Partial<PhoneJob>): void {
  Object.assign(job, patch, { updatedAt: nowIso() })
}

export function listJobs(): PhoneJob[] {
  return jobs.map((j) => ({ ...j }))
}

/** Download & analyze from the robot screen: the logs around a time this many minutes ago. */
export async function startAnalyze(input: PhoneAnalyzeInput): Promise<PhoneJob> {
  const ago = Math.max(0, Math.min(7 * 24 * 60, Math.round(input.agoMinutes)))
  return startLogs({
    locationId: input.locationId,
    ip: input.ip,
    label: input.label,
    at: Date.now() - ago * 60e3,
    minutes: input.minutes,
    event: 'Download & analyze was started from FloorPilot (phone app).',
    analyze: {
      template: input.template,
      question: input.question,
      faultCodes: input.faultCodes,
      agent: input.agent
    }
  })
}

/**
 * The robot's logs around `at`, every module: saved into the Downloads folder, or with `analyze`
 * extracted into the library and analyzed. Answers at once with the job, which the phone follows
 * in `jobs`.
 */
export async function startLogs(input: PhoneLogsInput): Promise<PhoneJob> {
  const settings = await getSettings()
  const minutes = Math.max(1, Math.min(15, Math.round(input.minutes)))
  const time = msToWall(wallMsOf(new Date(input.at)))
  let auto: AutoAnalysis | undefined
  if (input.analyze) {
    const { template, faultCodes, agent } = input.analyze
    const question =
      input.analyze.question.trim() || (TEMPLATES.find((t) => t.id === template)?.text ?? '')
    if (!question) throw new Error('Write the question for the agent')
    const { title, prompt } = robotLogsAnalysis({
      template,
      question,
      codes: faultCodes,
      event: input.event?.trim() || undefined,
      time,
      minutes,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
    })
    auto = {
      title,
      prompt,
      agent: agent || settings.agent,
      reportLanguage: normalizeReportLanguage(settings.reportLanguage)
    }
  }
  const job: PhoneJob = {
    id: randomBytes(6).toString('hex'),
    locationId: input.locationId,
    ip: input.ip,
    label: input.label.trim().slice(0, 60) || input.ip,
    at: time,
    minutes,
    state: 'preparing',
    got: 0,
    total: 0,
    analyze: !!auto,
    createdAt: nowIso(),
    updatedAt: nowIso()
  }
  jobs.unshift(job)
  jobs.splice(KEEP)

  void (async () => {
    const key = `phone|${job.id}`
    const onDownload = (k: unknown, got: unknown, total: unknown): void => {
      if (k !== key) return
      update(job, { state: 'downloading', got: Number(got) || 0, total: Number(total) || 0 })
    }
    const onStage = (k: unknown, stage: unknown): void => {
      if (k !== key) return
      if (stage === 'extracting' || stage === 'analyzing') update(job, { state: stage })
    }
    mainEvents.on('vos:download', onDownload)
    mainEvents.on('vos:robotLogs', onStage)
    try {
      const mods = await vos.getLogModules({ ip: input.ip, locationId: input.locationId })
      const modules = mods.groups.flatMap((g) => g.items.map((i) => i.value))
      if (!modules.length) throw new Error('VOS lists no log modules for this robot')
      update(job, { state: 'downloading' })
      const r = await downloadRobotLogs({
        no: mods.no,
        ip: input.ip,
        locationId: input.locationId,
        label: job.label,
        at: time,
        minutes,
        modules,
        key,
        analyze: auto
      })
      if (!auto) update(job, { state: 'saved', file: r.file })
      else if (r.analysisId) update(job, { state: 'started', analysisId: r.analysisId })
      else update(job, { state: 'error', error: r.analyzeError ?? 'No analysis was started' })
    } catch (e) {
      update(job, { state: 'error', error: e instanceof Error ? e.message : String(e) })
    } finally {
      mainEvents.off('vos:download', onDownload)
      mainEvents.off('vos:robotLogs', onStage)
    }
  })()

  return { ...job }
}
