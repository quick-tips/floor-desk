// Tools → Robot time zones: the time zone of every robot VOS lists at a location, in one go.
//
// Each online robot is asked through VOS for its smallest log package: the "Robot basic info"
// module uptime (about 130 KB, a few seconds). The robot always adds params-v9.json, whose
// pts_info.timeZone is the time zone set on it, and puts the files in a folder it names with its own
// clock (<ip>_<yymmddhhmmss>): against the moment it was asked, that gives the offset its clock
// actually shows. Robots VOS lists offline or under repair are not asked; their latest dump in the
// library stands in, as it does for a robot that gives no answer. A check runs a few robots at a
// time, can be stopped, and its last report is kept per location.

import { app } from "electron";
import { spawn } from "child_process";
import { promises as fsp } from "fs";
import { join } from "path";
import type { Dump, RobotClockResult, TimeZoneReport, VosRobot } from "../shared/types";
import { parseUtcOffset, ptsTimeZone } from "../shared/timezone";
import { collectedEpoch, wallHere, wallToMs } from "../shared/vos";
import { getLibrary, tarBinary } from "./library";
import { getSettings, resolveLocation } from "./settings";
import { broadcast, errMsg, paths, readJson, writeJson } from "./util";
import * as vos from "./vos";
import { t } from "../shared/i18n";

/** Robots asked at once. */
const PARALLEL = 4
/** A robot that sends nothing for this long is given up (a full log download allows 10 min). */
const STALL_MS = 90e3
/** At most one progress broadcast this often while robots are being checked. */
const BROADCAST_MS = 400
/** The "Robot basic info" group of the VOS log modules (vos.getLogModules labels it). */
const BASIC_INFO = 'Robot basic info'

interface Run {
  report: TimeZoneReport
  stop: boolean
}

const runs = new Map<string, Run>()
const reportFile = (locationId: string): string =>
  join(paths.data, 'time-zones', `${locationId}.json`)

/** The check running at the location, else its last one; null when it was never checked. */
export async function getTimeZoneReport(locationId: string): Promise<TimeZoneReport | null> {
  const run = runs.get(locationId)
  if (run) return run.report
  const saved = await readJson<TimeZoneReport | null>(reportFile(locationId), null)
  if (!saved?.running) return saved
  // the app closed during that check: the robots it hadn't finished were not checked
  return {
    ...saved,
    running: false,
    robots: saved.robots.map((r) =>
      r.state === 'waiting' || r.state === 'checking' ? { ...r, state: 'cancelled' } : r
    )
  }
}

/**
 * Starts checking every robot VOS lists at the location, or only `ips` (the others keep their last
 * results). Resolves with the report as soon as the robot list is known; progress is broadcast as
 * 'timeZones:changed' (locationId).
 */
export async function startTimeZoneCheck(
  locationId: string,
  ips?: string[]
): Promise<TimeZoneReport> {
  const loc = resolveLocation(await getSettings(), locationId)
  const running = runs.get(loc.id)
  if (running) return running.report
  const robots = (await vos.listAllRobots(loc.id)).sort(byIp)
  const only = ips?.length ? new Set(ips) : null
  const last = only ? await getTimeZoneReport(loc.id) : null
  const lastBy = new Map((last?.robots ?? []).map((r) => [robotKey(r), r]))
  const dumps = (await getLibrary()).dumps.filter((d) => d.locationId === loc.id)

  const report: TimeZoneReport = {
    locationId: loc.id,
    startedAt: Date.now(),
    running: true,
    robots: robots.map((r): RobotClockResult => {
      const base: RobotClockResult = {
        ip: r.ip,
        code: r.code,
        vin: r.vin || undefined,
        no: r.no,
        status: r.status,
        state: 'waiting'
      }
      if (only && !(r.ip && only.has(r.ip))) {
        const kept = lastBy.get(robotKey(base))
        return kept
          ? { ...kept, status: r.status }
          : withDump({ ...base, state: 'unchecked' }, dumps)
      }
      if (r.status === 0 || r.status === 2) return withDump({ ...base, state: 'offline' }, dumps)
      return base
    })
  }
  const run: Run = { report, stop: false }
  runs.set(loc.id, run)
  await save(report)
  broadcast('timeZones:changed', loc.id)
  void work(run, dumps)
  return report
}

/** Stops the location's check: robots not asked yet are left out; ones being asked finish. */
export async function stopTimeZoneCheck(locationId: string): Promise<void> {
  const run = runs.get(locationId)
  if (run) run.stop = true
}

async function work(run: Run, dumps: Dump[]): Promise<void> {
  const { report } = run
  let sentAt = 0
  let timer: NodeJS.Timeout | undefined
  const changed = (): void => {
    if (timer) return
    const wait = Math.max(0, sentAt + BROADCAST_MS - Date.now())
    timer = setTimeout(() => {
      timer = undefined
      sentAt = Date.now()
      broadcast('timeZones:changed', report.locationId)
    }, wait)
  }
  const queue = report.robots.filter((r) => r.state === 'waiting')
  const worker = async (): Promise<void> => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      if (run.stop) {
        r.state = 'cancelled'
        continue
      }
      r.state = 'checking'
      changed()
      try {
        Object.assign(r, await askRobot(report.locationId, r), {
          state: 'done',
          source: 'vos',
          error: undefined,
          dumpName: undefined
        })
      } catch (e) {
        Object.assign(r, withDump({ ...r, state: 'failed' }, dumps), {
          error: errMsg(e)
        })
      }
      changed()
    }
  }
  try {
    await Promise.all(Array.from({ length: PARALLEL }, worker))
  } finally {
    clearTimeout(timer)
    report.running = false
    report.finishedAt = Date.now()
    runs.delete(report.locationId)
    await save(report).catch(() => undefined)
    broadcast('timeZones:changed', report.locationId)
  }
}

/** Asks one robot through VOS for its basic info and reads its time zone from it. */
async function askRobot(
  locationId: string,
  r: RobotClockResult
): Promise<Pick<RobotClockResult, 'timeZone' | 'clockOffsetMin' | 'robotTime' | 'checkedAt'>> {
  const target = { locationId, no: r.no, ip: r.ip }
  const modules = await vos.getLogModules(target)
  const basic = modules.groups.find((g) => g.label === BASIC_INFO)?.items ?? []
  const module = basic.find((m) => /uptime/i.test(m.value)) ?? basic[0]
  if (!module) throw new Error(t('VOS offers no basic info module for this robot'))
  const dir = await fsp.mkdtemp(join(app.getPath('temp'), 'rla-time-zone-'))
  try {
    const askedAt = Date.now()
    const { file } = await vos.downloadRobotLogs(
      {
        locationId,
        no: modules.no,
        ip: r.ip,
        label: r.ip ?? String(modules.no),
        at: wallHere(askedAt),
        minutes: 1,
        modules: [module.value],
        key: `time-zone:${locationId}:${r.ip ?? modules.no}`
      },
      { dir, stallMs: STALL_MS }
    )
    const out = join(dir, 'files')
    await extract(file, out)
    return { ...(await readBasicInfo(out, askedAt)), checkedAt: askedAt }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** The time zone setting and clock reading from an extracted basic info package. */
async function readBasicInfo(
  root: string,
  askedAt: number
): Promise<Pick<RobotClockResult, 'timeZone' | 'clockOffsetMin' | 'robotTime'>> {
  // <outer ip>_<time asked for>/{params-v9.json, uptime.log, <ip>_<robot clock>/}
  const top = await findParams(root)
  if (!top) throw new Error(t('The robot sent no params-v9.json'))
  const params = JSON.parse(await fsp.readFile(join(top, 'params-v9.json'), 'utf8'))
  const timeZone = ptsTimeZone(params)
  const inner = (await fsp.readdir(top, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => FOLDER_TIME.exec(e.name))
    .find(Boolean)
  let robotWall: number | null = null
  if (inner) {
    const [, yy, mo, dd, hh, mi, ss] = inner
    robotWall = wallToMs(`20${yy}-${mo}-${dd} ${hh}:${mi}:${ss}`)
  } else {
    // older robots: only the time of day uptime printed, on the day nearest the request
    const uptime = await fsp.readFile(join(top, 'uptime.log'), 'utf8').catch(() => '')
    const m = /^\s*(\d\d):(\d\d):(\d\d)\s+up\b/m.exec(uptime)
    if (m) {
      const day = Date.UTC(1970, 0, 1, +m[1], +m[2], +m[3])
      const base = Math.floor(askedAt / 86400e3) * 86400e3
      robotWall = [-1, 0, 1]
        .map((k) => base + k * 86400e3 + day)
        .reduce((a, b) => (Math.abs(b - askedAt) < Math.abs(a - askedAt) ? b : a))
    }
  }
  // the robot packs within seconds of being asked: round to the 15 minutes time zones come in
  const offset = robotWall === null ? null : Math.round((robotWall - askedAt) / 900e3) * 15
  const plausible = offset !== null && offset >= -12 * 60 && offset <= 14 * 60
  return {
    timeZone,
    clockOffsetMin: plausible ? offset : parseUtcOffset(timeZone),
    robotTime:
      robotWall === null
        ? undefined
        : new Date(robotWall).toISOString().slice(0, 19).replace('T', ' ')
  }
}

/** "10.0.2.131_261201102529" -> yy, mm, dd, hh, mm, ss */
const FOLDER_TIME = /^\d{1,3}(?:\.\d{1,3}){3}_(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/

/** The folder holding params-v9.json: the package root or a folder up to two levels down. */
async function findParams(dir: string, depth = 0): Promise<string | null> {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  if (entries.some((e) => e.isFile() && e.name === 'params-v9.json')) return dir
  if (depth >= 2) return null
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const found = await findParams(join(dir, e.name), depth + 1)
    if (found) return found
  }
  return null
}

function extract(archive: string, dest: string): Promise<void> {
  return fsp.mkdir(dest, { recursive: true }).then(
    () =>
      new Promise<void>((resolve, reject) => {
        const p = spawn(tarBinary(), ['-xf', archive, '-C', dest], { windowsHide: true })
        let err = ''
        p.stderr.on('data', (b) => (err = (err + b.toString()).slice(-2000)))
        p.on('error', reject)
        p.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error(err.trim() || `tar exited with ${code}`))
        )
      })
  )
}

/** A robot not reached through VOS, with what its latest dump in the library says. */
function withDump(r: RobotClockResult, dumps: Dump[]): RobotClockResult {
  const latest = dumps
    .filter((d) => d.ip && d.ip === r.ip)
    .sort((a, b) => (b.collectedAt ?? b.addedAt).localeCompare(a.collectedAt ?? a.addedAt))[0]
  if (!latest) return r
  return {
    ...r,
    timeZone: latest.robot.timeZone,
    clockOffsetMin: latest.utcOffsetMin ?? parseUtcOffset(latest.robot.timeZone),
    robotTime: latest.collectedAt?.replace('T', ' '),
    checkedAt: collectedEpoch(latest) ?? Date.parse(latest.addedAt),
    source: 'dump',
    dumpName: latest.name
  }
}

function robotKey(r: { ip?: string; vin?: string; no?: string | number }): string {
  return r.ip ?? r.vin ?? String(r.no)
}

/** IPs in numeric order; robots without one last. */
function byIp(a: VosRobot, b: VosRobot): number {
  const n = (ip?: string): number[] => (ip ?? '999.999.999.999').split('.').map(Number)
  const [x, y] = [n(a.ip), n(b.ip)]
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return (x[i] || 0) - (y[i] || 0)
  return 0
}

async function save(report: TimeZoneReport): Promise<void> {
  await writeJson(reportFile(report.locationId), report)
}
