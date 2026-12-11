// Robot logs downloaded for the phone: Download & analyze (the robot screen) and an event's logs
// (the Errors tab), the same as the window's (robotLogs.ts), with every log module the robot
// offers, and the question and message the window would give the agent. Photos and videos the phone
// sends while the logs download are staged under the job's id (media.ts): then they join the dump
// the logs become, or, for logs saved into Downloads, go into a folder beside them there.

import { randomBytes } from "crypto";
import type { PhoneAnalyzeInput, PhoneJob, PhoneLogsInput } from "../../shared/phone";
import { robotLogsAnalysis, TEMPLATES } from "../../shared/templates";
import { type AutoAnalysis, normalizeReportLanguage } from "../../shared/types";
import { msToWall, wallMsOf } from "../../shared/vos";
import * as media from "../media";
import { downloadRobotLogs } from "../robotLogs";
import { getSettings } from "../settings";
import { errMsg, mainEvents, nowIso } from "../util";
import * as vos from "../vos";

/** Jobs kept for the phone to list, newest first. */
const KEEP = 30
/** The longest an analysis waits for photos and videos the phone is still sending for its logs. */
const PHONE_WAIT_MS = 3 * 60e3
const jobs: PhoneJob[] = []

function update(job: PhoneJob, patch: Partial<PhoneJob>): void {
  Object.assign(job, patch, { updatedAt: nowIso() })
}

/** The logs are still on their way: photos sent for them are staged. */
const staging = (j: PhoneJob): boolean =>
  !j.dumpId && j.state !== 'error' && j.state !== 'started' && j.state !== 'saved'

/** Logs saved into Downloads (Download only): photos sent for them go into their folder there. */
const savedOnly = (j: PhoneJob): boolean => !j.analyze && j.state === 'saved'

/** The folder in Downloads for photos sent for a job's logs that are no dump. */
const asideFolder = (j: PhoneJob): string =>
  media.setAsideFolder(`${j.label} ${j.at.slice(0, 16).replace(':', '')}`)

/**
 * A job as the phone sees it, with the photos and videos sent for its logs while they are no dump:
 * staged while they download, then in the folder they were put in ([] once they joined the dump).
 */
async function forPhone(j: PhoneJob): Promise<PhoneJob> {
  const items = staging(j)
    ? await media.listStaged(j.id)
    : !j.dumpId && j.mediaFolder
      ? await media.listFolder(j.mediaFolder)
      : []
  return {
    ...j,
    media: items.map(media.phoneMedia),
    takesMedia: !!j.dumpId || staging(j) || savedOnly(j)
  }
}

/** The jobs, with the photos and videos sent for each (see forPhone). */
export async function listJobs(): Promise<PhoneJob[]> {
  return Promise.all(jobs.map(forPhone))
}

/** Thumbnails of the photos and videos sent for a job's logs (see forPhone). */
export function jobThumbs(jobId: string, names: string[]): Promise<Record<string, string | null>> {
  const job = jobs.find((j) => j.id === jobId)
  return job && !staging(job) && !job.dumpId && job.mediaFolder
    ? media.folderThumbsForPhone(job.mediaFolder, names)
    : media.stagedThumbsForPhone(jobId, names)
}

/**
 * Where a photo or video sent for a job's logs goes: staged while they download; then their dump,
 * or for logs saved into Downloads their folder there. Throws when the logs never got anywhere.
 */
export function uploadTarget(jobId: string): media.UploadTarget {
  const job = jobs.find((j) => j.id === jobId)
  if (!job) throw new Error('This download is no longer on the computer')
  if (job.dumpId) return { dumpId: job.dumpId }
  if (staging(job)) return { staged: job.id }
  if (savedOnly(job)) {
    const dir = asideFolder(job)
    update(job, { mediaFolder: dir })
    return { dir }
  }
  const why = job.error ? `: ${job.error}` : ''
  throw new Error(
    job.analyze ? `The logs didn't reach the log library${why}` : `The logs weren't saved${why}`
  )
}

/**
 * The logs are in the library: the photos and videos sent meanwhile join their dump, and those the
 * phone is still sending are waited for (a while), so the agent is told of them.
 */
async function intoDump(
  job: PhoneJob,
  dumpId: string,
  step: (detail: string) => void
): Promise<void> {
  update(job, { dumpId })
  try {
    await media.settleStaged(job.id, { dumpId })
  } catch (e) {
    update(job, {
      error: `Photos and videos from the phone could not be moved into the log dump: ${errMsg(e)}`
    })
  }
  if (job.analyze && media.phoneSending(job.id, dumpId)) {
    step('Waiting for the photos and videos the phone is still sending…')
    await media.waitForPhone(job.id, dumpId, PHONE_WAIT_MS)
  }
}

/**
 * The job is over. Photos and videos sent for logs that are no dump (saved into Downloads, or that
 * didn't reach the library) go into a folder in Downloads first, so the phone, which stops asking
 * about a finished job, sees where.
 */
async function end(job: PhoneJob, patch: Partial<PhoneJob>): Promise<void> {
  if (job.dumpId) {
    update(job, patch)
    return
  }
  const dir = asideFolder(job)
  let moved = 0
  try {
    moved = await media.settleStaged(job.id, { dir })
  } catch (e) {
    const error = patch.error ?? job.error ?? ''
    patch = {
      ...patch,
      error: `${error} Photos and videos from the phone are still in ${dir}: ${errMsg(e)}`.trim()
    }
  }
  // with the state, so no answer in between says it is over without saying where they are
  update(job, patch)
  if (moved || media.stillSending(job.id)) update(job, { mediaFolder: dir })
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
        { onDump: (dumpId, step) => intoDump(job, dumpId, step) }
      )
      if (!auto) await end(job, { state: 'saved', file: r.file })
      else if (r.analysisId) await end(job, { state: 'started', analysisId: r.analysisId })
      else await end(job, { state: 'error', error: r.analyzeError ?? 'No analysis was started' })
    } catch (e) {
      await end(job, { state: 'error', error: errMsg(e) })
    } finally {
      mainEvents.off('vos:download', onDownload)
      mainEvents.off('vos:robotLogs', onStage)
    }
  })()

  return forPhone(job)
}
