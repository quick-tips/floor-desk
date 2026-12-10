// Robot logs downloaded for the phone: Download & analyze (the robot screen) and an event's logs
// (the Errors tab), the same as the window's (robotLogs.ts), with every log module the robot
// offers, and the question and message the window would give the agent. Photos and videos the phone
// sends for logs going into the library wait for their dump, staged under the job's id (media.ts).

import { randomBytes } from 'crypto'
import type { PhoneAnalyzeInput, PhoneJob, PhoneLogsInput } from '../../shared/phone'
import { robotLogsAnalysis, TEMPLATES } from '../../shared/templates'
import { type AutoAnalysis, normalizeReportLanguage } from '../../shared/types'
import { msToWall, wallMsOf } from '../../shared/vos'
import * as media from '../media'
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

/** The logs are still on their way into the library: photos sent for them are staged. */
const staging = (j: PhoneJob): boolean =>
  !!j.analyze && !j.dumpId && j.state !== 'error' && j.state !== 'started'

/** The jobs, with the photos and videos staged for each until its logs are in the library. */
export async function listJobs(): Promise<PhoneJob[]> {
  return Promise.all(
    jobs.map(async (j) => ({
      ...j,
      media: staging(j) ? (await media.listStaged(j.id)).map(media.phoneMedia) : []
    }))
  )
}

/**
 * Where a photo or video sent for a job's logs goes: their dump once they are in the library, else
 * staged until they are. Throws when they won't be in the library.
 */
export function uploadTarget(jobId: string): media.UploadTarget {
  const job = jobs.find((j) => j.id === jobId)
  if (!job) throw new Error('This download is no longer on the computer')
  if (job.dumpId) return { dumpId: job.dumpId }
  if (!job.analyze) {
    throw new Error(
      "These logs are saved into the Downloads folder, not the log library: photos and videos can't be added to them"
    )
  }
  if (!staging(job)) {
    throw new Error(`The logs didn't reach the log library${job.error ? `: ${job.error}` : ''}`)
  }
  return { staged: job.id }
}

/** The logs are in the library: the photos and videos sent meanwhile join their dump. */
async function intoDump(job: PhoneJob, dumpId: string): Promise<void> {
  update(job, { dumpId })
  try {
    await media.settleStaged(job.id, { dumpId })
  } catch (e) {
    update(job, {
      error: `Photos and videos from the phone could not be moved into the log dump: ${e instanceof Error ? e.message : String(e)}`
    })
  }
}

/** The logs didn't reach the library: the photos and videos sent for them go into Downloads. */
async function setMediaAside(job: PhoneJob): Promise<void> {
  const dir = media.setAsideFolder(`${job.label} ${job.at.slice(0, 16).replace(':', '')}`)
  try {
    const moved = await media.settleStaged(job.id, { dir })
    if (moved || media.stillSending(job.id)) update(job, { mediaFolder: dir })
  } catch (e) {
    update(job, {
      error:
        `${job.error ?? ''} Photos and videos from the phone are still in ${dir}: ${e instanceof Error ? e.message : String(e)}`.trim()
    })
  }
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
      const r = await downloadRobotLogs(
        {
          no: mods.no,
          ip: input.ip,
          locationId: input.locationId,
          label: job.label,
          at: time,
          minutes,
          modules,
          key,
          analyze: auto
        },
        { onDump: (dumpId) => intoDump(job, dumpId) }
      )
      if (!auto) update(job, { state: 'saved', file: r.file })
      else if (r.analysisId) update(job, { state: 'started', analysisId: r.analysisId })
      else update(job, { state: 'error', error: r.analyzeError ?? 'No analysis was started' })
    } catch (e) {
      update(job, { state: 'error', error: e instanceof Error ? e.message : String(e) })
    } finally {
      mainEvents.off('vos:download', onDownload)
      mainEvents.off('vos:robotLogs', onStage)
    }
    if (job.analyze && !job.dumpId) await setMediaAside(job)
  })()

  return { ...job, media: [] }
}
