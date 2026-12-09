// What a paired phone can ask (src/shared/phone.ts, PhoneMethods). Every parameter is checked here:
// the request was sealed with the phone's key, but is still treated as input from the network.

import { app } from 'electron'
import { hostname } from 'os'
import { z } from 'zod'
import type { PhoneAnalysisSummary, PhoneMethod, PhoneResult } from '../../shared/phone'
import { ALL_LOCATIONS, type AnalysisMeta } from '../../shared/types'
import { getMeta, listAnalyses, readReport } from '../agent'
import { getSettings } from '../settings'
import * as vos from '../vos'
import { cameraFrame, closeCamera, listCameras, openCamera, showCamera } from './camera'
import { listJobs, startAnalyze, startLogs } from './jobs'
import * as robots from './robotLink'

const sid = z.string().min(1).max(40)
const locationId = z.string().min(1).max(80)
const ip = z.string().min(7).max(45)
const cid = z.string().min(1).max(40)
const camera = z.object({
  src: z.enum(['ipu', 'qrlocation']),
  type: z.number().int().min(1).max(3)
})

const schemas = {
  hello: z.object({}),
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
    label: z.string().max(80),
    agoMinutes: z
      .number()
      .finite()
      .min(0)
      .max(7 * 24 * 60),
    minutes: z.number().finite().min(1).max(15),
    template: z.enum(['root', 'fault', 'health', 'custom']),
    question: z.string().max(4000),
    faultCodes: z.string().max(200),
    agent: z.enum(['claude', 'agy', '']).optional()
  }),
  'robot.logs': z.object({
    locationId,
    ip,
    label: z.string().max(80),
    at: z.number().int().min(0),
    minutes: z.number().finite().min(1).max(15),
    event: z.string().max(2000).optional(),
    analyze: z
      .object({
        template: z.enum(['root', 'fault', 'health', 'custom']),
        question: z.string().max(4000),
        faultCodes: z.string().max(200),
        agent: z.enum(['claude', 'agy', '']).optional()
      })
      .optional()
  }),
  jobs: z.object({}),
  analyses: z.object({
    locationId: z.string().max(80).optional(),
    limit: z.number().int().min(1).max(200).optional()
  }),
  analysis: z.object({ id: z.string().min(1).max(80) })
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
  analyses: async (p) =>
    (await listAnalyses())
      .filter((m) => !p.locationId || m.locationId === p.locationId)
      .slice(0, p.limit ?? 50)
      .map(summaryOf),
  analysis: async (p) => {
    await listAnalyses()
    const m = getMeta(p.id)
    if (!m) throw new Error('No such analysis on this computer')
    return { summary: summaryOf(m), report: await readReport(p.id) }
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
