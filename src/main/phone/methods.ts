// What a paired phone can ask (src/shared/phone.ts, PhoneMethods). Every parameter is checked here:
// the request was sealed with the phone's key, but is still treated as input from the network.

import { app } from 'electron'
import { hostname } from 'os'
import { z } from 'zod'
import type {
  PhoneAnalysisSummary,
  PhoneDump,
  PhoneLibraryJob,
  PhoneMethod,
  PhoneResult
} from '../../shared/phone'
import { effectiveTypeId } from '../../shared/robotTypes'
import {
  ALL_LOCATIONS,
  type AnalysisMeta,
  type Dump,
  type Job,
  type RobotType
} from '../../shared/types'
import { getMeta, listAnalyses, readReport } from '../agent'
import { installedAgents } from '../agents'
import { getDump, getJobs, getLibrary } from '../library'
import * as media from '../media'
import { getRobotTypes } from '../robotTypes'
import { getSettings } from '../settings'
import * as vos from '../vos'
import { cameraFrame, closeCamera, listCameras, openCamera, showCamera } from './camera'
import { downloadsOf, jobThumbs, listJobs, startAnalyze, startLogs, uploadTarget } from './jobs'
import * as robots from './robotLink'

const sid = z.string().min(1).max(40)
const locationId = z.string().min(1).max(80)
const ip = z.string().min(7).max(45)
const cid = z.string().min(1).max(40)
const dumpId = z.string().regex(/^[0-9a-f]{12}$/)
const jobId = z.string().regex(/^[0-9a-f]{12}$/)
const mediaName = z.string().min(1).max(200)
const uploadId = z.string().regex(/^[0-9a-f]{16}$/)
const camera = z.object({
  src: z.enum(['ipu', 'qrlocation']),
  type: z.number().int().min(1).max(3)
})
/** What a download of a robot's logs is asked for with, analyzed or not. */
const label = z.string().max(80)
const minutes = z.number().finite().min(1).max(15)
/** The analysis of the logs it brings. */
const question = {
  template: z.enum(['root', 'fault', 'health', 'custom']),
  question: z.string().max(4000),
  faultCodes: z.string().max(200),
  agent: z.enum(['claude', 'agy', 'codex', '']).optional()
}
/** Photos and videos are a dump's, or sent for a job's logs. */
const mediaOwner = { dumpId: dumpId.optional(), jobId: jobId.optional() }
const hasOneOwner = (p: { dumpId?: string; jobId?: string }): boolean => !p.dumpId !== !p.jobId
const OWNER_NEEDED = 'Give a dumpId or a jobId'

const schemas = {
  hello: z.object({}),
  agents: z.object({}),
  'vos.logins': z.object({}),
  robots: z.object({ locationId }),
  'vos.fleet': z.object({ locationId }),
  'vos.events': z.object({
    locationId,
    from: z.number().int().min(0),
    to: z.number().int().min(0),
    ips: z.array(ip).max(5000),
    source: z.enum(['FAULT', 'OPERATION', 'HARDWARE']).optional(),
    behavior: z.string().max(200).optional(),
    page: z.number().int().min(1).max(1e6)
  }),
  'robot.open': z.object({ locationId, ip }),
  'robot.state': z.object({ sid }),
  'robot.call': z.object({
    sid,
    command: z.string().regex(/^[A-Za-z0-9_]{1,64}$/),
    params: z.record(z.string(), z.unknown()).optional(),
    language: z.enum(['en-us', 'zh-cn']).optional()
  }),
  'robot.drive': z.object({
    sid,
    vel: z.number().finite(),
    omega: z.number().finite(),
    fast: z.boolean().optional()
  }),
  'robot.stop': z.object({ sid }),
  'robot.close': z.object({ sid }),
  'robot.pathMap': z.object({ locationId, ip }),
  'camera.list': z.object({ locationId, ip }),
  'camera.open': z.object({ locationId, ip, camera }),
  'camera.frame': z.object({ cid, after: z.number().int().min(0) }),
  'camera.show': z.object({ cid, camera }),
  'camera.close': z.object({ cid }),
  analyze: z.object({
    locationId,
    ip,
    label,
    agoMinutes: z
      .number()
      .finite()
      .min(0)
      .max(7 * 24 * 60),
    minutes,
    ...question
  }),
  'robot.logs': z.object({
    locationId,
    ip,
    label,
    at: z.number().int().min(0),
    minutes,
    event: z.string().max(2000).optional(),
    analyze: z.object(question).optional()
  }),
  jobs: z.object({}),
  'library.jobs': z.object({}),
  analyses: z.object({
    locationId: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(200).optional()
  }),
  analysis: z.object({ id: z.string().min(1).max(80) }),
  dumps: z.object({
    locationId: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(1000).optional(),
    sort: z.enum(['collected', 'added']).optional()
  }),
  dump: z.object({ id: dumpId }),
  'media.thumbs': z
    .object({ ...mediaOwner, names: z.array(mediaName).max(12) })
    .refine(hasOneOwner, OWNER_NEEDED),
  'media.view': z.object({ dumpId, name: mediaName }),
  'media.begin': z
    .object({
      ...mediaOwner,
      name: mediaName,
      size: z
        .number()
        .int()
        .min(1)
        .max(4 * 1024 ** 3),
      takenAt: z.number().int().min(0).optional()
    })
    .refine(hasOneOwner, OWNER_NEEDED),
  'media.chunk': z.object({
    uploadId,
    offset: z.number().int().min(0),
    // base64 of one piece (media.UPLOAD_CHUNK bytes)
    data: z
      .string()
      .min(1)
      .max(Math.ceil(media.UPLOAD_CHUNK / 3) * 4)
  }),
  'media.finish': z.object({ uploadId }),
  'media.cancel': z.object({ uploadId }),
  'media.remove': z.object({ dumpId, name: mediaName })
} satisfies Record<PhoneMethod, z.ZodType>

const summaryOf = (m: AnalysisMeta): PhoneAnalysisSummary => ({
  id: m.id,
  title: m.title,
  status: m.status,
  locationId: m.locationId,
  dumpName: m.dumpName,
  robotTypeName: m.robotTypeName,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
  hasReport: m.hasReport,
  error: m.error,
  findings: m.findings
})

const phoneDump = (d: Dump, types: RobotType[], analyses: AnalysisMeta[]): PhoneDump => ({
  id: d.id,
  name: d.name,
  locationId: d.locationId,
  ip: d.ip,
  robotCode: d.robot.robotCode,
  robotTypeName:
    types.find((t) => t.id === effectiveTypeId(d))?.name ?? d.robot.robotTypeName ?? '',
  collectedAt: d.collectedAt,
  addedAt: d.addedAt,
  notes: d.notes,
  media: d.mediaCount ?? 0,
  analyses: analyses.filter((a) => a.dumpId === d.id).length
})

/** How long a finished job stays in the phone's list. */
const FINISHED_SHOWN_MS = 60 * 60e3

const bringsLogs = (j: Job): j is Job & { kind: PhoneLibraryJob['kind'] } =>
  j.kind === 'vos' || j.kind === 'extract' || j.kind === 'copy'

/**
 * The jobs list's downloads and imports, robot logs with the download the phone follows (to send
 * photos and videos for them); where a job's file is on this computer stays here.
 */
async function libraryJobs(): Promise<PhoneLibraryJob[]> {
  const since = Date.now() - FINISHED_SHOWN_MS
  const shown = getJobs()
    .filter(bringsLogs)
    .filter((j) => j.status === 'running' || Date.parse(j.finishedAt ?? j.startedAt) >= since)
  const downloads = await downloadsOf(shown.filter((j) => j.kind === 'vos').map((j) => j.id))
  return shown.map(
    ({ id, kind, label, status, error, startedAt, finishedAt, progress, detail }) => ({
      id,
      kind,
      label,
      status,
      error,
      startedAt,
      finishedAt,
      progress,
      detail,
      download: downloads.get(id)
    })
  )
}

type Handlers = {
  [M in PhoneMethod]: (p: z.infer<(typeof schemas)[M]>, device: string) => Promise<PhoneResult<M>>
}

const handlers: Handlers = {
  hello: async () => {
    const s = await getSettings()
    return {
      pcName: hostname(),
      appVersion: app.getVersion(),
      locations: s.locations.map((l) => ({ id: l.id, name: l.name, vos: !!l.vosServer.trim() })),
      activeLocationId: s.activeLocationId === ALL_LOCATIONS ? '' : s.activeLocationId,
      defaultAgent: s.agent
    }
  },
  agents: async () => ({
    defaultAgent: (await getSettings()).agent,
    installed: await installedAgents()
  }),
  'vos.logins': async () => vos.loginsForPhone(),
  robots: async (p) => vos.listAllRobots(p.locationId),
  'vos.fleet': async (p) => vos.listFleetRobots(p.locationId),
  'vos.events': async (p) => vos.getEvents(p),
  'robot.open': async (p, device) => robots.openSession(device, p.locationId, p.ip),
  'robot.state': async (p, device) => robots.sessionState(device, p.sid),
  'robot.call': async (p, device) =>
    robots.call(device, p.sid, p.command, p.params ?? {}, p.language),
  'robot.drive': async (p, device) => robots.drive(device, p.sid, p.vel, p.omega, !!p.fast),
  'robot.stop': async (p, device) => robots.stop(device, p.sid),
  'robot.close': async (p, device) => {
    robots.closeSession(device, p.sid)
    return null
  },
  'robot.pathMap': async (p) => vos.getPathMap(p.locationId, p.ip),
  'camera.list': async (p) => listCameras(p.locationId, p.ip),
  'camera.open': async (p, device) => openCamera(device, p.locationId, p.ip, p.camera),
  'camera.frame': async (p, device) => cameraFrame(device, p.cid, p.after),
  'camera.show': async (p, device) => showCamera(device, p.cid, p.camera),
  'camera.close': async (p, device) => {
    closeCamera(device, p.cid)
    return null
  },
  analyze: async (p) => startAnalyze(p),
  'robot.logs': async (p) => startLogs(p),
  jobs: async () => listJobs(),
  'library.jobs': async () => libraryJobs(),
  analyses: async (p) =>
    (await listAnalyses())
      .filter((m) => !p.locationId || m.locationId === p.locationId)
      .slice(0, p.limit ?? 50)
      .map(summaryOf),
  analysis: async (p) => {
    const m = await getMeta(p.id)
    if (!m) throw new Error('No such analysis on this computer')
    return { summary: summaryOf(m), report: await readReport(p.id) }
  },
  dumps: async (p) => {
    const [{ dumps }, types, analyses] = await Promise.all([
      getLibrary(),
      getRobotTypes(),
      listAnalyses()
    ])
    // newest collected first, as the library gives them
    if (p.sort === 'added') dumps.sort((a, b) => b.addedAt.localeCompare(a.addedAt))
    return dumps
      .filter((d) => !p.locationId || d.locationId === p.locationId)
      .slice(0, p.limit ?? 200)
      .map((d) => phoneDump(d, types, analyses))
  },
  dump: async (p) => {
    const d = await getDump(p.id)
    if (!d) throw new Error('This log dump is no longer in the library on this computer')
    const [types, analyses, items] = await Promise.all([
      getRobotTypes(),
      listAnalyses(),
      media.listMedia(d.id)
    ])
    return {
      dump: phoneDump(d, types, analyses),
      media: items.map(media.phoneMedia),
      analyses: analyses.filter((a) => a.dumpId === d.id).map(summaryOf)
    }
  },
  'media.thumbs': async (p) =>
    p.jobId ? jobThumbs(p.jobId, p.names) : media.thumbsForPhone(p.dumpId!, p.names),
  'media.view': async (p) => media.viewForPhone(p.dumpId, p.name),
  'media.begin': async ({ dumpId, jobId, ...file }, device) =>
    media.beginUpload(device, jobId ? uploadTarget(jobId) : { dumpId: dumpId! }, file),
  'media.chunk': async (p, device) => media.uploadChunk(device, p.uploadId, p.offset, p.data),
  'media.finish': async (p, device) =>
    media.phoneMedia(await media.finishUpload(device, p.uploadId)),
  'media.cancel': async (p, device) => {
    await media.cancelUpload(device, p.uploadId)
    return null
  },
  'media.remove': async (p) => {
    await media.removeMedia(p.dumpId, p.name)
    return null
  }
}

/** Runs one phone request; throws with a message for the phone. */
export async function dispatch(method: string, params: unknown, device: string): Promise<unknown> {
  if (!Object.hasOwn(schemas, method)) throw new Error(`Unknown request: ${method}`)
  const m = method as PhoneMethod
  const parsed = schemas[m].safeParse(params ?? {})
  if (!parsed.success) throw new Error(`Bad ${m} request: ${parsed.error.issues[0]?.message ?? ''}`)
  const run = handlers[m] as (p: unknown, device: string) => Promise<unknown>
  return run(parsed.data, device)
}
