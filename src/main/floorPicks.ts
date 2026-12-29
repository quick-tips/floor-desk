// Client for a site's FloorPicks server (the floor-picks repository): the way to what the robot
// system recorded of its robots. FloorPicks has the login of the site's database and answers fixed,
// read-only questions about it, so FloorDesk needs neither a login nor a way into the database.
//
//   GET /api/location        the site it is for
//   GET /api/robots/states   the robots' states in a window (FloorPicks' README, Robot states)

import { safeStorage } from "electron";
import { promises as fsp } from "fs";
import { join } from "path";
import type { FloorPicksInput, FloorPicksTestResult, Location } from "../shared/types";
import { wallHere } from "../shared/vos";
import { t } from "../shared/i18n";
import { errMsg, isRec, paths, readJson, type Rec, writeJson } from "./util";

/** FloorPicks stops its database after 20 s. */
const TIMEOUT_MS = 30_000

/** One state of one robot, as FloorPicks gives it (RobotState in its src/shared/types.ts). */
export interface RobotState {
  /** Its code, the same as in VOS. */
  robot: string
  /** When it began (ISO, UTC), by the robot system's clock. */
  at: string
  /** How long it lasted; null for the state the robot is in now. */
  ms: number | null
  /** IDLE, READY, BUSY, LOCKED, CHARGING, PAUSE, SHUTDOWN, PREPARE or ERROR. */
  state: string
  /** REGISTERED (online with the robot system), REGISTERING or UNREGISTERED. */
  online: string
  /** CONNECTED or DISCONNECTED. */
  network: string
  cause: string
  jobType: string
  /** The jobSn in the robot's own logs. */
  job: string
  codes: string[]
  /** Whether the robot system took it for an error; codes without it are warnings. */
  error: boolean
  loaded: boolean
}

export interface RobotStates {
  /** Oldest first. */
  states: RobotState[]
  /** More matched than the limit: these are the newest. */
  more: boolean
  /** The oldest state still kept; null when there are none. */
  keptFrom: string | null
  /** The robots known around then, when none matched for the robot asked for. */
  robots?: string[]
}

export interface RobotStatesQuery {
  /** Epoch ms. */
  from: number
  to: number
  /** A robot's code; every robot when left out. */
  robot?: string
  /** Fault codes, or families of them (MOC0025*). */
  codes?: string[]
  /** A job type (DEADLOCK) or a job number. */
  job?: string
  /** Only errors, codes, pauses, shutdowns and robots not online. */
  trouble?: boolean
  limit: number
}

// ---------------------------------------------------------------- password (encrypted per location)

const credFile = (): string => join(paths.data, 'floorpicks-credentials.json')

async function readCredMap(): Promise<Record<string, string>> {
  const c = await readJson<{ passwords?: Record<string, string> } | null>(credFile(), null)
  return isRec(c?.passwords) ? { ...c.passwords } : {}
}

/** Saves a location's FloorPicks password encrypted; '' forgets it. */
export async function setPassword(locationId: string, password: string): Promise<void> {
  if (!locationId) throw new Error(t('Save the location before setting its FloorPicks password'))
  const map = await readCredMap()
  if (password) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) {
      throw new Error(t("This computer can't encrypt the password, so it was not saved"))
    }
    map[locationId] = (await safeStorage.encryptStringAsync(password)).toString('base64')
  } else {
    if (!(locationId in map)) return
    delete map[locationId]
  }
  if (Object.keys(map).length) await writeJson(credFile(), { passwords: map })
  else await fsp.rm(credFile(), { force: true })
}

async function readPassword(locationId: string): Promise<string> {
  const encoded = locationId && (await readCredMap())[locationId]
  if (!encoded) return ''
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'))).result
  } catch {
    return ''
  }
}

export const hasPassword = async (locationId: string): Promise<boolean> =>
  !!(await readPassword(locationId))

// ---------------------------------------------------------------- requests

interface Conn {
  server: string
  user: string
  password: string
}

/** An address as its origin ("10.0.2.20:8080/wes" -> "http://10.0.2.20:8080"); '' if it isn't one. */
function originOf(server: string): string {
  const s = server.trim()
  if (!s) return ''
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : `http://${s}`).origin
  } catch {
    return ''
  }
}

async function get(c: Conn, path: string, query: Record<string, string> = {}): Promise<Rec> {
  const server = originOf(c.server)
  if (!server) throw new Error(t('Enter the FloorPicks address as you open it in a browser'))
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (c.user) {
    const login = Buffer.from(`${c.user}:${c.password}`, 'utf8').toString('base64')
    headers.Authorization = `Basic ${login}`
  }
  const url = new URL(path, server)
  url.search = new URLSearchParams(query).toString()
  let status: number
  let body: unknown = null
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
    status = res.status
    const text = await res.text()
    try {
      body = JSON.parse(text)
    } catch {
      // another web server, most likely: said below
    }
  } catch (e) {
    // fetch says only "fetch failed": why is in its cause
    const cause = (e as { cause?: { code?: string; message?: string } }).cause
    const why =
      e instanceof Error && e.name === 'TimeoutError'
        ? t('no answer in {n} s', { n: TIMEOUT_MS / 1000 })
        : cause?.code || cause?.message || errMsg(e)
    throw new Error(
      t("Can't reach FloorPicks at {server}: {why}. Are you on the site network?", { server, why }),
      { cause: e }
    )
  }
  if (status === 401) {
    throw new Error(
      c.user
        ? t('FloorPicks refused the login. Check the user and password in Locations.')
        : t('FloorPicks asks for a login. Enter its user and password in Locations.')
    )
  }
  const error = isRec(body) && typeof body.error === 'string' ? body.error : ''
  if (error === 'No such API') {
    throw new Error(t('This FloorPicks is too old to give robot states. Update it on its server.'))
  }
  if (error) throw new Error(t('FloorPicks: {error}', { error }))
  if (status !== 200 || !isRec(body)) throw notFloorPicks(server)
  return body
}

const notFloorPicks = (server: string): Error =>
  new Error(t('{server} does not answer like FloorPicks. Check the address.', { server }))

async function readStates(c: Conn, q: RobotStatesQuery): Promise<RobotStates> {
  const body = await get(c, '/api/robots/states', {
    from: new Date(q.from).toISOString(),
    to: new Date(q.to).toISOString(),
    limit: String(q.limit),
    ...(q.robot ? { robot: q.robot } : {}),
    ...(q.codes?.length ? { codes: q.codes.join(',') } : {}),
    ...(q.job ? { job: q.job } : {}),
    ...(q.trouble ? { trouble: '1' } : {})
  })
  if (!Array.isArray(body.states)) throw notFloorPicks(originOf(c.server))
  return body as unknown as RobotStates
}

/** What the robot system recorded of a location's robots, through its FloorPicks server. */
export async function getRobotStates(loc: Location, q: RobotStatesQuery): Promise<RobotStates> {
  const { floorPicksServer: server, floorPicksUser: user } = loc
  return readStates({ server, user, password: await readPassword(loc.id) }, q)
}

/** Checks settings not saved yet: that it is FloorPicks, whose, and that it has robot states. */
export async function testConnection(input: FloorPicksInput): Promise<FloorPicksTestResult> {
  const c: Conn = {
    server: input.server,
    user: input.user.trim(),
    password: input.password || (await readPassword(input.locationId))
  }
  try {
    const { name } = await get(c, '/api/location')
    if (typeof name !== 'string') throw notFloorPicks(originOf(c.server))
    const now = Date.now()
    const { keptFrom } = await readStates(c, { from: now - 600e3, to: now, limit: 1 })
    return {
      ok: true,
      message: keptFrom
        ? t("Connected to FloorPicks of {name}, which has the robots' states since {date}.", {
            name,
            date: wallHere(Date.parse(keptFrom)).slice(0, 10)
          })
        : t('Connected to FloorPicks of {name}, but it has no robot states yet.', { name })
    }
  } catch (e) {
    return { ok: false, message: errMsg(e) }
  }
}
