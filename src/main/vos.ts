// Client for the VOS (Vehicle Operation Suit) server: reads a robot's Error History so it can be shown
// next to a log dump and given to the agent.
//
// Endpoints (taken from the VOS "Robot Logs" web app, which calls the same server):
//   POST /ops/login                {user, pwd, clientVersion, clientId}          -> {token}
//   POST /faas/sys/getRobotsInfo   {pageNumber, pageSize, keyword}               -> {success, data: [robot], dataTotal}
//   POST /faas/faultReport/page    {name, pageNum, pageSize, sorter, robotVin}   -> {success, data: [fault], total}
// Requests carry the raw token in the Authorization header (no "Bearer").

import { app, safeStorage, session, type Session } from 'electron'
import { createHash, randomUUID } from 'crypto'
import { promises as fsp } from 'fs'
import { join } from 'path'
import type {
  Dump,
  Settings,
  VosCertInfo,
  VosConnectionInput,
  VosErrors,
  VosFault,
  VosRobot,
  VosStatus,
  VosTestResult
} from '../shared/types'
import { faultSpan, VOS_MARGIN_HOURS, wallToMs } from '../shared/vos'
import { getDump, onNewDumps, runJob } from './library'
import { getSettings } from './settings'
import { broadcast, nowIso, paths, readJson, writeJson } from './util'

const PAGE_SIZE = 100
/** Stop paging after this many rows (newest first) even if the range start wasn't reached. */
const MAX_ROWS = 5000
/** Without a collection time, keep only the newest rows. */
const LATEST_ROWS = 200
/** Auto-fetch only dumps collected within this many days (VOS keeps limited history). */
const AUTO_FETCH_MAX_AGE_DAYS = 30
const TIMEOUT_MS = 20000

type Rec = Record<string, unknown>

class VosAuthError extends Error {}
class VosCertError extends Error {
  constructor(readonly cert: VosCertInfo) {
    super('The VOS server certificate is not trusted')
  }
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

// ---------------------------------------------------------------- connection

interface Conn {
  server: string
  protocol: 'https' | 'http'
  user: string
  fingerprint: string
  /** Undefined = use the saved password. */
  password?: string
}

function connFromSettings(s: Settings): Conn | null {
  const server = normalizeServer(s.vosServer)
  if (!server) return null
  return {
    server,
    protocol: s.vosProtocol === 'http' ? 'http' : 'https',
    user: s.vosUser.trim(),
    fingerprint: s.vosCertFingerprint
  }
}

/** "https://1.2.3.4:11015/" -> "1.2.3.4:11015" */
function normalizeServer(s: string): string {
  return s
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/\/.*$/, '')
}

function hostOf(server: string): string {
  return server.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
}

/** Last certificate a VOS host presented that we rejected, by hostname. */
const rejected = new Map<string, VosCertInfo>()
const sessions = new Map<string, Session>()

/**
 * One in-memory session per trusted fingerprint. Chromium caches certificate decisions per session,
 * so trusting a new fingerprint has to start from a fresh session.
 */
function sessionFor(fingerprint: string): Session {
  const key = fingerprint || 'none'
  let ses = sessions.get(key)
  if (ses) return ses
  ses = session.fromPartition(`vos-${createHash('sha1').update(key).digest('hex').slice(0, 12)}`)
  ses.setCertificateVerifyProc((req, cb) => {
    if (req.errorCode === 0) return cb(-3) // chain is trusted: keep Chromium's verdict
    if (fingerprint && req.certificate.fingerprint === fingerprint) return cb(0)
    rejected.set(req.hostname, {
      fingerprint: req.certificate.fingerprint,
      subject: req.certificate.subjectName,
      issuer: req.certificate.issuerName,
      validTo: new Date(req.certificate.validExpiry * 1000).toISOString().slice(0, 10),
      changed: !!fingerprint
    })
    cb(-2)
  })
  sessions.set(key, ses)
  return ses
}

async function post(c: Conn, path: string, body: unknown, token?: string): Promise<unknown> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json; charset=utf-8',
    'Accept-Language': 'en-US'
  }
  if (token) headers.Authorization = token
  let res: Response
  try {
    res = await sessionFor(c.fingerprint).fetch(`${c.protocol}://${c.server}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch (e) {
    const cert = rejected.get(hostOf(c.server))
    if (c.protocol === 'https' && cert && cert.fingerprint !== c.fingerprint) {
      throw new VosCertError({ ...cert, changed: !!c.fingerprint })
    }
    const timedOut = e instanceof Error && e.name === 'TimeoutError'
    throw new Error(
      `Can't reach VOS at ${c.server}: ${timedOut ? 'no answer in 20 s' : errMsg(e)}. Are you on the site network?`,
      { cause: e }
    )
  }
  if (res.status === 401) throw new VosAuthError('VOS rejected the login token')
  if (!res.ok) throw new Error(`VOS ${path} answered HTTP ${res.status}`)
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`VOS ${path} did not answer with JSON`)
  }
}

/** Throws on a VOS-level failure ({success:false} or {code: non-200}); returns the body object. */
function unwrap(body: unknown, what: string): Rec {
  if (!isRec(body)) throw new Error(`${what}: unexpected answer from VOS`)
  if (body.success === true) return body
  const code = body.code
  const message = str(body.message ?? body.msg)
  if (code === 401 || code === '401') throw new VosAuthError(message || 'VOS login expired')
  if (body.success === false || (code && code !== 200 && code !== '200')) {
    throw new Error(`${what}: ${message || `VOS error ${str(code)}`}`)
  }
  return body
}

// ---------------------------------------------------------------- credentials & token

const credFile = (): string => join(paths.data, 'vos-credentials.json')

export async function setPassword(password: string): Promise<void> {
  token = null
  if (!password) {
    await fsp.rm(credFile(), { force: true })
    return
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("This computer can't encrypt the password, so it was not saved")
  }
  const encrypted = await safeStorage.encryptStringAsync(password)
  await writeJson(credFile(), { password: encrypted.toString('base64') })
}

async function readPassword(): Promise<string | null> {
  const c = await readJson<{ password?: string } | null>(credFile(), null)
  if (!c?.password) return null
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(c.password, 'base64'))).result
  } catch {
    return null
  }
}

let token: { value: string; expires: number; key: string } | null = null

/** Forget the cached login (after the connection settings change). */
export function resetSession(): void {
  token = null
}

function jwtExpiry(t: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'))
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

/**
 * Build version of the installed VOS desktop app (e.g. "1.4.0.2026110603"), which it sends as
 * `clientVersion` when signing in. VOS servers refuse sign-ins from clients older than the server,
 * so this app signs in as the installed VOS app's version. Read on every login so an upgraded VOS
 * app is picked up without restarting. '' when the VOS app isn't found.
 */
async function vosClientVersion(): Promise<string> {
  const roots = [
    join(process.env.LOCALAPPDATA || join(app.getPath('home'), 'AppData', 'Local'), 'Programs'),
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)']
  ]
  for (const root of roots) {
    if (!root) continue
    for (const dir of ['VehicleOperationSuit', 'Vehicle Operation Suit']) {
      for (const res of ['app', 'app.asar']) {
        const file = join(root, dir, 'resources', res, '.release', 'main', 'version', 'info')
        const v = (await fsp.readFile(file, 'utf8').catch(() => '')).trim()
        if (/^\d+(\.\d+)+$/.test(v)) return v
      }
    }
  }
  return ''
}

const clientFile = (): string => join(paths.data, 'vos-client.json')

/** Stable id for this installation, sent as `clientId` like the VOS app sends its own. */
async function clientId(): Promise<string> {
  const saved = await readJson<{ clientId?: string } | null>(clientFile(), null)
  if (saved?.clientId && /^[a-zA-Z0-9_-]{1,128}$/.test(saved.clientId)) return saved.clientId
  const id = randomUUID()
  await writeJson(clientFile(), { clientId: id })
  return id
}

async function login(c: Conn): Promise<string> {
  const pwd = c.password || (await readPassword())
  if (!c.user || !pwd) throw new Error('Enter the VOS user and password in Settings → VOS')
  const clientVersion = await vosClientVersion()
  const answer = await post(c, '/ops/login', {
    user: c.user,
    pwd,
    clientVersion,
    clientId: await clientId()
  })
  const policy = isRec(answer) && isRec(answer.data) ? answer.data.versionPolicy : null
  if (isRec(answer) && answer.success !== true && isRec(policy) && policy.versionValid === false) {
    throw new Error(
      `VOS login: ${str(answer.message) || 'this VOS client version is not allowed'} ` +
        (clientVersion
          ? `(This app signs in as the VOS app installed on this computer, version ${clientVersion}. Upgrade the VOS app, then try again.)`
          : '(This app signs in as the VOS app installed on this computer, and none was found. Install the VOS app, then try again.)')
    )
  }
  const body = unwrap(answer, 'VOS login')
  const data = isRec(body.data) ? body.data : body
  const t = str(data.token ?? data.access_token ?? body.token).replace(/^Bearer\s+/i, '')
  if (!t) throw new Error('VOS login answered without a token')
  return t
}

async function getToken(c: Conn, force: boolean): Promise<string> {
  const key = `${c.protocol}://${c.server}|${c.user}|${c.fingerprint}`
  if (!force && !c.password && token?.key === key && token.expires > Date.now() + 60e3) {
    return token.value
  }
  const t = await login(c)
  if (!c.password) token = { value: t, expires: jwtExpiry(t) ?? Date.now() + 6 * 3600e3, key }
  return t
}

/** Authenticated call; logs in again once when the token was rejected. */
async function call(c: Conn, path: string, body: unknown, ctx?: { token?: string }): Promise<Rec> {
  for (let attempt = 0; ; attempt++) {
    const t = ctx?.token && attempt === 0 ? ctx.token : await getToken(c, attempt > 0)
    try {
      return unwrap(await post(c, path, body, t), path)
    } catch (e) {
      if (e instanceof VosAuthError && attempt === 0) continue
      if (e instanceof VosAuthError) {
        throw new Error('VOS rejected the login. Check the user and password in Settings → VOS.', {
          cause: e
        })
      }
      throw e
    }
  }
}

function rowsOf(b: Rec): unknown[] {
  const d = b.data
  if (Array.isArray(d)) return d
  for (const src of [d, b]) {
    if (!isRec(src)) continue
    for (const k of ['list', 'records', 'rows', 'items', 'data']) {
      if (Array.isArray(src[k])) return src[k] as unknown[]
    }
  }
  return []
}

function totalOf(b: Rec): number | null {
  const d = isRec(b.data) ? b.data : {}
  const n = Number(b.total ?? b.dataTotal ?? d.total ?? d.dataTotal)
  return Number.isFinite(n) ? n : null
}

// ---------------------------------------------------------------- settings page

export async function getStatus(): Promise<VosStatus> {
  const s = await getSettings()
  return { configured: !!connFromSettings(s), hasPassword: !!(await readPassword()) }
}

/** Server and user from the VOS app's own config, to pre-fill Settings (the password is not read). */
export async function detectFromVosApp(): Promise<{
  server: string
  protocol: 'https' | 'http'
  user: string
} | null> {
  for (const dir of ['VehcileOperationSuit', 'VehicleOperationSuit']) {
    const cfg = await readJson<Rec | null>(join(app.getPath('appData'), dir, 'config.json'), null)
    if (!cfg) continue
    const remember = isRec(cfg.VOSLoginRememberMe) ? cfg.VOSLoginRememberMe : {}
    const info = isRec(cfg.userInfo) ? cfg.userInfo : {}
    const server = str(cfg.CurrentServer ?? remember.server)
    if (!server) continue
    return {
      server,
      protocol: str(cfg.protocol) === 'http' ? 'http' : 'https',
      user: str(remember.user ?? info.user)
    }
  }
  return null
}

export async function testConnection(input: VosConnectionInput): Promise<VosTestResult> {
  const c: Conn = {
    server: normalizeServer(input.server),
    protocol: input.protocol === 'http' ? 'http' : 'https',
    user: input.user.trim(),
    fingerprint: input.fingerprint,
    password: input.password || undefined
  }
  if (!c.server) return { ok: false, message: 'Enter the VOS server address (host:port)' }
  try {
    const t = await login(c)
    const b = await call(c, '/faas/sys/getRobotsInfo', { pageNumber: 1, pageSize: 1 }, { token: t })
    const n = totalOf(b)
    return {
      ok: true,
      message: `Logged in as ${c.user}${n !== null ? `. VOS lists ${n} robot${n === 1 ? '' : 's'}.` : '.'}`
    }
  } catch (e) {
    if (e instanceof VosCertError) {
      return {
        ok: false,
        message: e.cert.changed
          ? 'The server presented a different certificate than the one you trusted.'
          : "The server's certificate is not signed by a trusted authority (self-signed).",
        untrustedCert: e.cert
      }
    }
    return { ok: false, message: errMsg(e) }
  }
}

// ---------------------------------------------------------------- error history

function toRobot(r: Rec): VosRobot {
  return {
    vin: str(r.vin),
    code: str(r.code) || undefined,
    ip: str(r.ip) || undefined,
    type: str(r.type) || undefined
  }
}

async function findRobot(c: Conn, dump: Dump): Promise<VosRobot | null> {
  const code = dump.robot.robotCode
  const tries: [string, (r: VosRobot) => boolean][] = []
  if (dump.ip) tries.push([dump.ip, (r) => r.ip === dump.ip])
  if (code) tries.push([code, (r) => r.code === code || r.vin === code])
  for (const [keyword, match] of tries) {
    const b = await call(c, '/faas/sys/getRobotsInfo', { pageNumber: 1, pageSize: 50, keyword })
    const hit = rowsOf(b)
      .filter(isRec)
      .map(toRobot)
      .find((r) => r.vin && match(r))
    if (hit) return hit
  }
  return null
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')

function localWall(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

/** VOS time value -> wall time as the VOS client would show it (its local time). */
function toWall(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{10,13}$/.test(v.trim()))) {
    const n = Number(v)
    return localWall(new Date(n < 1e12 ? n * 1000 : n))
  }
  const s = str(v)
  if (/T/.test(s) && /(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const d = new Date(s)
    if (!Number.isNaN(d.getTime())) return localWall(d)
  }
  return wallToMs(s) !== null ? s.replace('T', ' ') : s
}

function toFault(r: Rec): VosFault {
  const state = Number(r.state)
  return {
    code: str(r.code ?? r.errorCode ?? r.faultCode),
    desc: str(r.desc ?? r.description ?? r.errorDesc ?? r.message),
    level: str(r.level ?? r.errorLevel),
    state:
      r.state === null || r.state === undefined || r.state === '' || !Number.isFinite(state)
        ? null
        : state,
    startTime: toWall(r.startTime ?? r.start_time),
    endTime: toWall(r.endTime ?? r.end_time),
    duration: str(r.duration),
    x: str(r.agv_x) || undefined,
    y: str(r.agv_y) || undefined
  }
}

/** Fault rows can be grouped (VOS shows them as a tree): include the children. */
function flatten(rows: unknown[]): Rec[] {
  const out: Rec[] = []
  for (const r of rows) {
    if (!isRec(r)) continue
    out.push(r)
    if (Array.isArray(r.children)) out.push(...flatten(r.children))
  }
  return out
}

interface FaultPage {
  faults: VosFault[]
  total: number | null
  truncated: boolean
  firstPage: unknown
}

async function fetchFaults(
  c: Conn,
  vin: string,
  collectedAt: string | undefined,
  hoursBefore: number
): Promise<FaultPage> {
  const collected = wallToMs(collectedAt)
  const lower = collected === null ? null : collected - (hoursBefore + VOS_MARGIN_HOURS) * 3600e3
  const upper = collected === null ? null : collected + VOS_MARGIN_HOURS * 3600e3
  const kept: VosFault[] = []
  let total: number | null = null
  let fetched = 0
  let truncated = false
  let firstPage: unknown = null

  for (let page = 1; ; page++) {
    const b = await call(c, '/faas/faultReport/page', {
      name: '',
      pageNum: page,
      pageSize: PAGE_SIZE,
      sorter: [{ column: 'startTime', order: 'desc' }],
      robotVin: vin
    })
    if (page === 1) firstPage = b
    total = totalOf(b) ?? total
    const rows = rowsOf(b)
    fetched += rows.length

    const times: number[] = []
    for (const r of rows) {
      if (isRec(r)) {
        const t = wallToMs(toWall(r.startTime ?? r.start_time))
        if (t !== null) times.push(t)
      }
    }
    for (const r of flatten(rows)) {
      const f = toFault(r)
      const span = faultSpan(f)
      // keep faults active at any point in the range (also ones that started before it)
      if (lower === null || upper === null || !span || (span[0] <= upper && span[1] >= lower)) {
        kept.push(f)
      }
    }

    if (rows.length < PAGE_SIZE || (total !== null && fetched >= total)) break
    // Newest first: once a page reaches back past the range start, older pages can't matter.
    // (Only trusted when the page really is in descending order.)
    const descending = times.length < 2 || times[0] >= times[times.length - 1]
    if (lower !== null && descending && times.length && Math.min(...times) < lower) break
    if (lower === null && fetched >= LATEST_ROWS) {
      truncated = true
      break
    }
    if (fetched >= MAX_ROWS) {
      truncated = true
      break
    }
  }

  const seen = new Set<string>()
  const faults = kept
    .filter((f) => {
      const k = `${f.code}|${f.startTime}|${f.endTime}|${f.desc}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => (wallToMs(b.startTime) ?? 0) - (wallToMs(a.startTime) ?? 0))
  return { faults, total, truncated, firstPage }
}

const errorsDir = (): string => join(paths.data, 'vos-errors')

function cacheFile(dumpId: string, suffix = ''): string {
  if (!/^[a-z0-9]+$/i.test(dumpId)) throw new Error('Invalid dump id')
  return join(errorsDir(), `${dumpId}${suffix}.json`)
}

export async function getDumpErrors(dumpId: string): Promise<VosErrors | null> {
  return readJson<VosErrors | null>(cacheFile(dumpId), null)
}

/** The first page of the last answer, as received - for checking the parsing. */
export function rawResponseFile(dumpId: string): string {
  return cacheFile(dumpId, '.raw')
}

const inflight = new Map<string, Promise<VosErrors>>()

/**
 * Fetch the robot's error history around the dump's collection time and cache it.
 * `vin`: undefined keeps the current VIN override, '' clears it, anything else sets it.
 * Failures are stored in `error` (the previous rows are kept when the robot didn't change).
 */
export function fetchDumpErrors(dumpId: string, vin?: string): Promise<VosErrors> {
  const running = inflight.get(dumpId)
  if (running && vin === undefined) return running
  const p = doFetch(dumpId, vin).finally(() => {
    if (inflight.get(dumpId) === p) inflight.delete(dumpId)
  })
  inflight.set(dumpId, p)
  return p
}

async function doFetch(dumpId: string, vin?: string): Promise<VosErrors> {
  const dump = await getDump(dumpId)
  if (!dump) throw new Error('Log dump not found - rescan the library')
  const prev = await getDumpErrors(dumpId)
  const vinOverride = vin === undefined ? prev?.vinOverride : vin.trim() || undefined
  const settings = await getSettings()
  const out: VosErrors = { dumpId, fetchedAt: nowIso(), vinOverride, robot: null, faults: [] }
  try {
    const c = connFromSettings(settings)
    if (!c) throw new Error('VOS is not set up. Add the server in Settings → VOS.')
    const robot = vinOverride ? { vin: vinOverride } : await findRobot(c, dump)
    if (!robot) {
      const by = [
        dump.ip && `IP ${dump.ip}`,
        dump.robot.robotCode && `code ${dump.robot.robotCode}`
      ]
      throw new Error(
        `No robot in VOS with ${by.filter(Boolean).join(' or ') || 'this IP'}. Enter its VIN below.`
      )
    }
    out.robot = robot
    const r = await fetchFaults(c, robot.vin, dump.collectedAt, settings.vosHoursBefore)
    out.faults = r.faults
    if (r.total !== null) out.total = r.total
    if (r.truncated) out.truncated = true
    await writeJson(rawResponseFile(dumpId), r.firstPage)
  } catch (e) {
    out.error =
      e instanceof VosCertError
        ? "The VOS server's certificate is not trusted yet. Run Test connection in Settings → VOS to review and trust it."
        : errMsg(e)
    if (prev && (!out.robot || prev.robot?.vin === out.robot.vin)) {
      out.robot = out.robot ?? prev.robot
      out.faults = prev.faults
      out.total = prev.total
      out.truncated = prev.truncated
    }
  }
  await writeJson(cacheFile(dumpId), out)
  broadcast('vos:changed', dumpId)
  return out
}

// ---------------------------------------------------------------- auto-fetch for new dumps

let queue: Promise<void> = Promise.resolve()

async function autoFetch(ids: string[]): Promise<void> {
  const settings = await getSettings()
  if (!settings.vosAutoFetch || !connFromSettings(settings)) return
  for (const id of ids) {
    const dump = await getDump(id)
    if (!dump || (await getDumpErrors(id))) continue
    const collected = wallToMs(dump.collectedAt)
    if (collected !== null && Date.now() - collected > AUTO_FETCH_MAX_AGE_DAYS * 86400e3) continue
    queue = queue.then(() =>
      runJob('vos', `VOS errors for ${dump.name}`, async () => {
        const r = await fetchDumpErrors(id)
        if (r.error) throw new Error(r.error)
      })
    )
  }
}

export function initVos(): void {
  onNewDumps((ids) => void autoFetch(ids))
}
