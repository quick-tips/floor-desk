// Client for the VOS (Vehicle Operation Suit) server: reads a robot's Error History so it can be shown
// next to a log dump and given to the agent.
//
// Endpoints (taken from the VOS "Robot Logs" web app, which calls the same server):
//   POST /ops/login                {user, pwd, clientVersion, clientId}          -> {token}
//   POST /faas/sys/getRobotsInfo   {pageNumber, pageSize, keyword}               -> {success, data: [robot], dataTotal}
//   POST /faas/faultReport/page    {name, pageNum, pageSize, sorter, robotVin}   -> {success, data: [fault], total}
//   POST /faas/logback/download    {no, errorId}                                 -> zip (or JSON error)
//   GET  /project/info             (no sign-in)              -> {success, data: {projectCode, projectName}}
// Requests carry the raw token in the Authorization header (no "Bearer").

import { app, safeStorage, session, type Session } from 'electron'
import { createHash, randomUUID } from 'crypto'
import { promises as fsp } from 'fs'
import type { FileHandle } from 'fs/promises'
import { basename, extname, join } from 'path'
import type {
  Dump,
  Settings,
  VosAppDetected,
  VosCertInfo,
  VosConnectionInput,
  VosDownload,
  VosErrorLogRequest,
  VosErrorMap,
  VosErrorMapQuery,
  VosErrorRange,
  VosErrorRangeQuery,
  VosErrors,
  VosEvent,
  VosEventKind,
  VosEventPage,
  VosEventQuery,
  VosEventTraceMissing,
  VosFault,
  VosFleetRobot,
  VosLogModules,
  VosLogTarget,
  VosMapRobot,
  VosProject,
  VosProjectResult,
  VosRobot,
  VosRobotLogRequest,
  VosStatus,
  VosTestResult
} from '../shared/types'
import {
  botKindOf,
  collectedEpoch,
  errorLogKey,
  eventTraceMissingText,
  faultInstants,
  faultSpan,
  VOS_MARGIN_HOURS,
  wallMsOf,
  wallToMs
} from '../shared/vos'
import type { PhoneVosLogin } from '../shared/phone'
import { t, tl } from '../shared/i18n'
import { getDump, onNewDumps, runJob } from './library'
import {
  DEFAULT_LOCATION_ID,
  getSettings,
  normalizeServer,
  noteVosProject,
  projectName,
  resolveLocation
} from './settings'
import {
  broadcast,
  errMsg,
  exists,
  isRec,
  nowIso,
  paths,
  readJson,
  type Rec,
  writeJson
} from './util'

const PAGE_SIZE = 100
/** Stop paging after this many rows (newest first) even if the range start wasn't reached. */
const MAX_ROWS = 5000
/** Without a collection time, keep only the newest rows. */
const LATEST_ROWS = 200
/** Auto-fetch only dumps collected within this many days (VOS keeps limited history). */
const AUTO_FETCH_MAX_AGE_DAYS = 30
const TIMEOUT_MS = 20000
/** An error-log download fails after this long without receiving anything (VOS may zip first). */
const DOWNLOAD_STALL_MS = 120000

class VosAuthError extends Error {}
/** HTTP 404: this VOS server doesn't have the endpoint (e.g. it predates the feature). */
class VosNotFoundError extends Error {}
class VosCertError extends Error {
  constructor(readonly cert: VosCertInfo) {
    super('The VOS server certificate is not trusted')
  }
}

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())

// ---------------------------------------------------------------- connection

interface Conn {
  locationId: string
  server: string
  protocol: 'https' | 'http'
  user: string
  fingerprint: string
  /** Undefined = use the saved password. */
  password?: string
}

function connFromLocation(s: Settings, locationId?: string): Conn | null {
  const loc = resolveLocation(s, locationId)
  const server = normalizeServer(loc.vosServer)
  if (!server) return null
  return {
    locationId: loc.id,
    server,
    protocol: loc.vosProtocol === 'http' ? 'http' : 'https',
    user: loc.vosUser.trim(),
    fingerprint: loc.vosCertFingerprint
  }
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

/**
 * POST a JSON body (or GET with `body` as the query string); resolves once the headers arrived with
 * a 2xx status.
 */
async function request(
  c: Conn,
  path: string,
  body: unknown,
  token: string | undefined,
  signal: AbortSignal,
  waitMs: number,
  method: 'GET' | 'POST' = 'POST'
): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Language': 'en-US' }
  if (method === 'POST') headers['Content-Type'] = 'application/json; charset=utf-8'
  if (token) headers.Authorization = token
  let url = `${c.protocol}://${c.server}${path}`
  if (method === 'GET' && isRec(body)) {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(body))
      if (v !== undefined && v !== null) q.set(k, String(v))
    url += `?${q}`
  }
  let res: Response
  try {
    res = await sessionFor(c.fingerprint).fetch(url, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      signal
    })
  } catch (e) {
    const cert = rejected.get(hostOf(c.server))
    if (c.protocol === 'https' && cert && cert.fingerprint !== c.fingerprint) {
      throw new VosCertError({ ...cert, changed: !!c.fingerprint })
    }
    const timedOut = signal.aborted || (e instanceof Error && e.name === 'TimeoutError')
    throw new Error(
      t("Can't reach VOS at {server}: {why}. Are you on the site network?", {
        server: c.server,
        why: timedOut ? t('no answer in {n} s', { n: waitMs / 1000 }) : errMsg(e)
      }),
      { cause: e }
    )
  }
  if (res.status === 401) throw new VosAuthError('VOS rejected the login token')
  if (res.status === 404) throw new VosNotFoundError(`VOS ${path} answered HTTP 404`)
  if (!res.ok) throw new Error(`VOS ${path} answered HTTP ${res.status}`)
  return res
}

async function post(
  c: Conn,
  path: string,
  body: unknown,
  token?: string,
  method: 'GET' | 'POST' = 'POST',
  timeoutMs = TIMEOUT_MS
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs)
  const res = await request(c, path, body, token, signal, timeoutMs, method)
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

interface CredStore {
  /** Legacy single-location encrypted password. */
  password?: string
  /** Encrypted passwords keyed by location id. */
  passwords?: Record<string, string>
}

async function readCredMap(): Promise<Record<string, string>> {
  const c = await readJson<CredStore | null>(credFile(), null)
  if (!c) return {}
  if (c.passwords && isRec(c.passwords)) {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(c.passwords)) {
      if (typeof v === 'string' && v) out[k] = v
    }
    return out
  }
  return c.password ? { [DEFAULT_LOCATION_ID]: c.password } : {}
}

export async function setPassword(locationId: string, password: string): Promise<void> {
  if (!locationId) throw new Error(t('Save the location before setting its VOS password'))
  resetSession(locationId)
  const map = await readCredMap()
  if (!password) {
    delete map[locationId]
    if (Object.keys(map).length === 0) await fsp.rm(credFile(), { force: true })
    else await writeJson(credFile(), { passwords: map })
    return
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error(t("This computer can't encrypt the password, so it was not saved"))
  }
  const encrypted = await safeStorage.encryptStringAsync(password)
  map[locationId] = encrypted.toString('base64')
  await writeJson(credFile(), { passwords: map })
}

export async function deletePassword(locationId: string): Promise<void> {
  if (!locationId) return
  await setPassword(locationId, '')
}

async function readPassword(locationId: string): Promise<string | null> {
  if (!locationId) return null
  const encoded = (await readCredMap())[locationId]
  if (!encoded) return null
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'))).result
  } catch {
    return null
  }
}

const tokens = new Map<string, { value: string; expires: number }>()
const loginPending = new Map<string, Promise<string>>()

/** Forget cached logins (after a location's connection settings change). */
export function resetSession(locationId?: string): void {
  if (!locationId) {
    tokens.clear()
    loginPending.clear()
    pageCache.clear()
    noEventTrace.clear()
    return
  }
  const prefix = `${locationId}|`
  for (const k of tokens.keys()) if (k.startsWith(prefix)) tokens.delete(k)
  for (const k of loginPending.keys()) if (k.startsWith(prefix)) loginPending.delete(k)
  for (const k of pageCache.keys()) if (k.startsWith(prefix)) pageCache.delete(k)
  for (const k of noEventTrace.keys()) if (k.startsWith(prefix)) noEventTrace.delete(k)
}

function jwtExpiry(t: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'))
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

/** Where an installed VOS desktop app's own files would be, most likely first. */
export function vosResourceDirs(): string[] {
  const dirs = ['VehicleOperationSuit', 'Vehicle Operation Suit']
  const resourceDirs =
    process.platform === 'darwin'
      ? ['/Applications', join(app.getPath('home'), 'Applications')].flatMap((root) =>
          dirs.map((d) => join(root, `${d}.app`, 'Contents', 'Resources'))
        )
      : [
          join(
            process.env.LOCALAPPDATA || join(app.getPath('home'), 'AppData', 'Local'),
            'Programs'
          ),
          process.env.ProgramFiles,
          process.env['ProgramFiles(x86)']
        ]
          .filter((r): r is string => !!r)
          .flatMap((root) => dirs.map((d) => join(root, d, 'resources')))
  return resourceDirs.flatMap((dir) => ['app', 'app.asar'].map((a) => join(dir, a)))
}

/**
 * Build version of the installed VOS desktop app (e.g. "1.4.0.2026110603"), which it sends as
 * `clientVersion` when signing in. VOS servers refuse sign-ins from clients older than the server,
 * so this app signs in as the installed VOS app's version. Read on every login so an upgraded VOS
 * app is picked up without restarting. '' when the VOS app isn't found.
 */
async function vosClientVersion(): Promise<string> {
  for (const dir of vosResourceDirs()) {
    const file = join(dir, '.release', 'main', 'version', 'info')
    const v = (await fsp.readFile(file, 'utf8').catch(() => '')).trim()
    if (/^\d+(\.\d+)+$/.test(v)) return v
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

/** Where the VOS desktop app keeps its settings (its folder name is misspelled in recent versions). */
export function vosAppConfigFiles(): string[] {
  return ['VehcileOperationSuit', 'VehicleOperationSuit'].map((dir) =>
    join(app.getPath('appData'), dir, 'config.json')
  )
}

/** The VOS desktop app's own settings, or null. */
async function readVosAppConfig(): Promise<Rec | null> {
  for (const file of vosAppConfigFiles()) {
    const cfg = await readJson<unknown>(file, null)
    if (isRec(cfg)) return cfg
  }
  return null
}

/**
 * The VOS cloud server the VOS app is set to ("https://…"), which its tickets go to; '' without one.
 * There is one for China and one for elsewhere, so it is never guessed.
 */
export async function vosCloudServer(): Promise<string> {
  const server = str((await readVosAppConfig())?.StoreCloudServerKey).replace(/\/+$/, '')
  return !server || /^https?:\/\//i.test(server) ? server : `https://${server}`
}

/** Whether two VOS server addresses are the same server ("https://1.2.3.4:11015/" = "1.2.3.4:11015"). */
export function sameVosServer(a: string, b: string): boolean {
  const n = normalizeServer(a).toLowerCase()
  return !!n && n === normalizeServer(b).toLowerCase()
}

/**
 * The password the installed VOS app saved for this server and user ("Remember password" when
 * signing in to it), or null. VOS keeps it as typed in its config.json; it is read on every login,
 * never copied, so a password changed in the VOS app is used here too.
 */
async function vosAppPassword(server: string, user: string): Promise<string | null> {
  const cfg = await readVosAppConfig()
  const r = cfg && isRec(cfg.VOSLoginRememberMe) ? cfg.VOSLoginRememberMe : null
  if (!r || typeof r.pwd !== 'string' || !r.pwd) return null
  return sameVosServer(server, str(r.server)) && !!user.trim() && str(r.user) === user.trim()
    ? r.pwd
    : null
}

/** Whether the installed VOS app saved a password for this server and user (for Locations). */
export async function vosAppHasPassword(server: string, user: string): Promise<boolean> {
  return !!(await vosAppPassword(server, user))
}

/** The password a location signs in with: its own, else the one the VOS app saved for it. */
async function passwordFor(
  locationId: string,
  server: string,
  user: string
): Promise<{ password: string; fromVosApp: boolean } | null> {
  const own = await readPassword(locationId)
  if (own) return { password: own, fromVosApp: false }
  const fromApp = await vosAppPassword(server, user)
  return fromApp ? { password: fromApp, fromVosApp: true } : null
}

async function login(c: Conn): Promise<string> {
  const saved = c.password ? null : await passwordFor(c.locationId, c.server, c.user)
  const pwd = c.password || saved?.password
  if (!c.user || !pwd) throw new Error(t('Enter the VOS user and password in Locations'))
  const clientVersion = await vosClientVersion()
  const answer = await post(c, '/ops/login', {
    user: c.user,
    pwd,
    clientVersion,
    clientId: await clientId()
  })
  const policy = isRec(answer) && isRec(answer.data) ? answer.data.versionPolicy : null
  if (isRec(answer) && answer.success !== true && isRec(policy) && policy.versionValid === false) {
    const why = str(answer.message) || t('this VOS client version is not allowed')
    throw new Error(
      clientVersion
        ? t(
            'VOS login: {why} (This app signs in as the VOS app installed on this computer, version {version}. Upgrade the VOS app, then try again.)',
            { why, version: clientVersion }
          )
        : t(
            'VOS login: {why} (This app signs in as the VOS app installed on this computer, and none was found. Install the VOS app, then try again.)',
            { why }
          )
    )
  }
  let body: Rec
  try {
    body = unwrap(answer, 'VOS login')
  } catch (e) {
    if (!saved?.fromVosApp) throw e
    throw new Error(
      t(
        '{error} (The password is the one the VOS app saved. Sign in to the VOS app again with Remember password, or enter the password in Locations.)',
        { error: errMsg(e) }
      ),
      { cause: e }
    )
  }
  const data = isRec(body.data) ? body.data : body
  const token = str(data.token ?? data.access_token ?? body.token).replace(/^Bearer\s+/i, '')
  if (!token) throw new Error('VOS login answered without a token')
  void noteProjectOf(c.locationId, c.server).catch(() => {})
  return token
}

async function getToken(c: Conn, force: boolean): Promise<string> {
  const key = `${c.locationId}|${c.protocol}://${c.server}|${c.user}|${c.fingerprint}`
  const cached = tokens.get(key)
  if (!force && !c.password && cached && cached.expires > Date.now() + 60e3) {
    return cached.value
  }
  const pending = loginPending.get(key)
  if (!force && !c.password && pending) {
    return pending
  }
  const p = login(c).then((t) => {
    if (!c.password) tokens.set(key, { value: t, expires: jwtExpiry(t) ?? Date.now() + 6 * 3600e3 })
    return t
  })
  if (!c.password) {
    loginPending.set(key, p)
    void p.finally(() => {
      if (loginPending.get(key) === p) loginPending.delete(key)
    })
  }
  return p
}

/** Runs `fn` with a login token; logs in again once when the token was rejected. */
async function authed<T>(c: Conn, fn: (token: string) => Promise<T>, first?: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = first && attempt === 0 ? first : await getToken(c, attempt > 0)
    try {
      return await fn(token)
    } catch (e) {
      if (e instanceof VosAuthError && attempt === 0) continue
      if (e instanceof VosAuthError) {
        throw new Error(t('VOS rejected the login. Check the user and password in Locations.'), {
          cause: e
        })
      }
      throw e
    }
  }
}

function call(
  c: Conn,
  path: string,
  body: unknown,
  ctx?: { token?: string; method?: 'GET' | 'POST' }
): Promise<Rec> {
  return authed(c, async (t) => unwrap(await post(c, path, body, t, ctx?.method), path), ctx?.token)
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

/**
 * Every location's VOS login, for a paired phone to sign in to VOS by itself (the phone link's
 * vos.logins, sent sealed under that phone's key): server, user, password (the location's own, else
 * the one the VOS app saved for it), the trusted certificate and the VOS app version this app signs
 * in as.
 */
export async function loginsForPhone(): Promise<PhoneVosLogin[]> {
  const s = await getSettings()
  const clientVersion = await vosClientVersion()
  const out: PhoneVosLogin[] = []
  for (const loc of s.locations) {
    const server = normalizeServer(loc.vosServer)
    if (!server) continue
    out.push({
      locationId: loc.id,
      name: loc.name,
      server,
      protocol: loc.vosProtocol === 'http' ? 'http' : 'https',
      user: loc.vosUser.trim(),
      password: (await passwordFor(loc.id, server, loc.vosUser))?.password ?? '',
      fingerprint: loc.vosCertFingerprint,
      clientVersion
    })
  }
  return out
}

// ---------------------------------------------------------------- project (the site's identity)

const PROJECT_TIMEOUT_MS = 8000
let projectSession: Session | null = null

/**
 * The session /project/info is read in, which accepts any certificate, as the VOS app does: that
 * request carries no token or password, and its answer only names the site. Everything else goes to
 * a location's own server with its own trusted certificate (sessionFor).
 */
function projectSessionOf(): Session {
  if (projectSession) return projectSession
  projectSession = session.fromPartition('vos-project')
  projectSession.setCertificateVerifyProc((_req, cb) => cb(0))
  return projectSession
}

/**
 * The project of the VOS server at `server` (Project Settings in VOS), which needs no sign-in. Its
 * code is unique to each VOS server: it tells the sites apart, even two whose servers have the same
 * address on their own networks.
 */
export async function readProject(server: string, protocol: 'https' | 'http'): Promise<VosProject> {
  const host = normalizeServer(server)
  if (!host) throw new Error(t('Enter the VOS server address (host:port)'))
  let res: Response
  try {
    res = await projectSessionOf().fetch(
      `${protocol === 'http' ? 'http' : 'https'}://${host}/project/info`,
      {
        headers: { Accept: 'application/json', 'Accept-Language': 'en-US' },
        signal: AbortSignal.timeout(PROJECT_TIMEOUT_MS)
      }
    )
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    throw new Error(
      t("Can't reach VOS at {server}: {why}. Are you on the site network?", {
        server: host,
        why: timedOut ? t('no answer in {n} s', { n: PROJECT_TIMEOUT_MS / 1000 }) : errMsg(e)
      }),
      { cause: e }
    )
  }
  if (res.status === 404) {
    throw new Error(
      t('VOS at {server} has no project settings to read (it may be older than they are)', {
        server: host
      })
    )
  }
  if (!res.ok) throw new Error(`VOS /project/info answered HTTP ${res.status}`)
  let body: unknown
  try {
    body = JSON.parse(await res.text())
  } catch {
    throw new Error('VOS /project/info did not answer with JSON')
  }
  const d = unwrap(body, 'VOS project').data
  const code = isRec(d) ? str(d.projectCode) : ''
  if (!code) {
    throw new Error(
      t('VOS at {server} has no project code: set one in its project settings', { server: host })
    )
  }
  return { code, name: isRec(d) ? str(d.projectName) : '' }
}

/** For Locations: the project of the server being entered, noted for the location when it is its own. */
export async function projectFor(
  server: string,
  protocol: 'https' | 'http',
  locationId?: string
): Promise<VosProjectResult> {
  try {
    const project = await readProject(server, protocol)
    if (locationId) await noteIfOwnServer(locationId, server, protocol, project)
    return { ok: true, project }
  } catch (e) {
    return { ok: false, message: errMsg(e) }
  }
}

/** Notes a project for a location when `server` is the location's saved server (not one being typed). */
async function noteIfOwnServer(
  locationId: string,
  server: string,
  protocol: 'https' | 'http',
  project: VosProject
): Promise<void> {
  const loc = (await getSettings()).locations.find((l) => l.id === locationId)
  if (loc && loc.vosProtocol === protocol && sameVosServer(loc.vosServer, server)) {
    await noteVosProject(loc.id, project)
  }
}

/** After a sign-in: the location's project, in case its server never answered before. */
async function noteProjectOf(locationId: string, server: string): Promise<void> {
  if (!locationId) return
  const loc = (await getSettings()).locations.find((l) => l.id === locationId)
  if (!loc) return
  const project = await readProject(server, loc.vosProtocol).catch(() => null)
  if (project) await noteIfOwnServer(locationId, server, loc.vosProtocol, project).catch(() => {})
}

/**
 * Reads every location's project (at startup): fills in the code of a location whose server never
 * answered, and the name of a project renamed in VOS. A server that doesn't answer (another site's)
 * changes nothing.
 */
export async function refreshLocationProjects(): Promise<void> {
  const s = await getSettings()
  const answers = await Promise.all(
    s.locations.map(async (loc) => {
      const server = normalizeServer(loc.vosServer)
      if (!server) return null
      const project = await readProject(server, loc.vosProtocol).catch(() => null)
      return project && { loc, server, project }
    })
  )
  // one after another: each write starts from the one before
  for (const a of answers) {
    if (a) await noteIfOwnServer(a.loc.id, a.server, a.loc.vosProtocol, a.project)
  }
}

export async function getStatus(locationId?: string): Promise<VosStatus> {
  const s = await getSettings()
  const loc = resolveLocation(s, locationId)
  return { hasPassword: !!(await readPassword(loc.id)) }
}

/** The VOS app's sign-in, from its config: what VosAppDetected has but the project code. */
export interface VosAppLogin {
  server: string
  protocol: 'https' | 'http'
  user: string
  /** The project's name as the VOS app last read it (it may be another server's for a moment). */
  name: string
  /**
   * Changes with each sign-in of the VOS app (a hash of its token, never the token), so a sign-in
   * to another site whose server has the same address is noticed too.
   */
  signIn: string
}

/**
 * Server and user from the VOS app's own config: the server it is signed in to, else the one it
 * remembers. Its saved password is not copied: logins read it from the VOS app each time
 * (vosAppPassword).
 */
export async function readVosAppLogin(): Promise<VosAppLogin | null> {
  const cfg = await readVosAppConfig()
  if (!cfg) return null
  const remember = isRec(cfg.VOSLoginRememberMe) ? cfg.VOSLoginRememberMe : {}
  const info = isRec(cfg.userInfo) ? cfg.userInfo : {}
  const project = isRec(cfg.projectInfo) ? cfg.projectInfo : {}
  const remembered = normalizeServer(str(remember.server))
  // CurrentServer is '' while the VOS app is signed out.
  const server = normalizeServer(str(cfg.CurrentServer)) || remembered
  if (!server) return null
  const token = str(cfg.UserToken)
  const signedIn = token
    ? createHash('sha256').update(token).digest('hex').slice(0, 16)
    : str(info.iat)
  return {
    server,
    protocol: str(cfg.protocol) === 'http' ? 'http' : 'https',
    user: (server === remembered && str(remember.user)) || str(info.user),
    name: str(project.projectName ?? cfg.projectName),
    signIn: `${server}|${signedIn}`
  }
}

/** The VOS app's sign-in with the project its server answers with (code '' when it didn't). */
export async function detectFromVosApp(): Promise<VosAppDetected | null> {
  const login = await readVosAppLogin()
  if (!login) return null
  const project = await readProject(login.server, login.protocol).catch(() => null)
  return {
    server: login.server,
    protocol: login.protocol,
    user: login.user,
    projectCode: project?.code ?? '',
    name: project ? projectName(project) : login.name
  }
}

export async function testConnection(input: VosConnectionInput): Promise<VosTestResult> {
  const c: Conn = {
    locationId: input.locationId,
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

/** An id field as VOS sent it (the server may expect a number back), or undefined. */
function idOf(v: unknown): string | number | undefined {
  return (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim())
    ? v
    : undefined
}

function toRobot(r: Rec): VosRobot {
  const status = Number(r.status)
  return {
    vin: str(r.vin),
    code: str(r.code) || undefined,
    ip: str(r.ip) || undefined,
    type: str(r.type) || undefined,
    no: idOf(r.no),
    status: r.status === null || r.status === '' || !Number.isFinite(status) ? undefined : status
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

/** VOS time value -> epoch ms when it is absolute (epoch, or ISO with a zone); null otherwise. */
function toEpoch(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{10,13}$/.test(v.trim()))) {
    const n = Number(v)
    return n < 1e12 ? n * 1000 : n
  }
  const s = str(v)
  if (!/T/.test(s) || !/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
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
    startAt: toEpoch(r.startTime ?? r.start_time),
    endAt: toEpoch(r.endTime ?? r.end_time),
    duration: str(r.duration),
    x: str(r.agv_x) || undefined,
    y: str(r.agv_y) || undefined,
    // VOS offers the captured error log only on top-level rows; grouped children carry faultId
    logId: 'faultId' in r ? undefined : idOf(r.id),
    robotNo: idOf(r.robotNo)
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

/**
 * A row as VOS groups it: the main error, with the codes of the others under it. Some main rows come
 * without a code (or a position) of their own, which the first error under them that has one gives.
 */
function toGroup(r: Rec): GroupedFault {
  const own = toFault(r)
  const under = Array.isArray(r.children) ? flatten(r.children).map(toFault) : []
  const named = own.code ? own : (under.find((f) => f.code) ?? own)
  const placed = own.x && own.y ? own : (under.find((f) => f.x && f.y) ?? own)
  return {
    ...own,
    code: named.code,
    desc: named.desc,
    level: named.level,
    x: placed.x,
    y: placed.y,
    related: under.filter((f) => f.code && f.code !== named.code)
  }
}

/** A main error with the ones grouped under it that have another code. */
type GroupedFault = VosFault & { related: VosFault[] }

interface FaultPage<F extends VosFault = VosFault> {
  faults: F[]
  total: number | null
  truncated: boolean
  firstPage: unknown
}

async function fetchFaults(
  c: Conn,
  vin: string,
  dump: Dump,
  hoursBefore: number
): Promise<FaultPage> {
  // fetchBetween compares on this computer's clock, which VOS times are shown on
  const at = collectedEpoch(dump)
  const collected = at === null ? null : wallMsOf(new Date(at))
  const lower = collected === null ? null : collected - (hoursBefore + VOS_MARGIN_HOURS) * 3600e3
  const upper = collected === null ? null : collected + VOS_MARGIN_HOURS * 3600e3
  return fetchBetween(c, vin, lower, upper)
}

/**
 * Pages of /faas/faultReport/page kept briefly for the VOS errors page, so moving its time window
 * back and forth doesn't page through VOS from the newest error again each time.
 */
const pageCache = new Map<string, { at: number; body: Rec }>()
const PAGE_CACHE_MS = 2 * 60e3

async function faultPage(
  c: Conn,
  vin: string,
  name: string,
  page: number,
  cache: boolean
): Promise<Rec> {
  const key = `${c.locationId}|${c.protocol}://${c.server}|${c.user}|${vin}|${name}|${page}`
  const hit = cache ? pageCache.get(key) : undefined
  if (hit && Date.now() - hit.at < PAGE_CACHE_MS) return hit.body
  const body = await call(c, '/faas/faultReport/page', {
    name,
    pageNum: page,
    pageSize: PAGE_SIZE,
    sorter: [{ column: 'startTime', order: 'desc' }],
    robotVin: vin
  })
  if (cache) {
    for (const [k, v] of pageCache) if (Date.now() - v.at >= PAGE_CACHE_MS) pageCache.delete(k)
    pageCache.set(key, { at: Date.now(), body })
  }
  return body
}

/** Faults active at any point between lower and upper (ms, wall time); null bounds = the newest. */
function fetchBetween(
  c: Conn,
  vin: string,
  lower: number | null,
  upper: number | null,
  opts: { name?: string; cache?: boolean } = {}
): Promise<FaultPage> {
  return pageBetween(c, vin, lower, upper, opts, (rows) => flatten(rows).map(toFault))
}

/** fetchBetween with `read` making the faults out of each page's rows. */
async function pageBetween<F extends VosFault>(
  c: Conn,
  vin: string,
  lower: number | null,
  upper: number | null,
  opts: { name?: string; cache?: boolean },
  read: (rows: unknown[]) => F[]
): Promise<FaultPage<F>> {
  const kept: F[] = []
  let total: number | null = null
  let fetched = 0
  let truncated = false
  let firstPage: unknown = null

  for (let page = 1; ; page++) {
    const b = await faultPage(c, vin, opts.name ?? '', page, !!opts.cache)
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
    for (const f of read(rows)) {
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

/** Forget cached VOS errors for one dump (e.g. after moving it to another location). */
export async function clearDumpErrors(dumpId: string): Promise<void> {
  await fsp.rm(cacheFile(dumpId), { force: true })
  await fsp.rm(rawResponseFile(dumpId), { force: true })
  broadcast('vos:changed', dumpId)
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
  if (!dump) throw new Error(t('Log dump not found - rescan the library'))
  const prev = await getDumpErrors(dumpId)
  const sameLocation = !prev?.locationId || prev.locationId === dump.locationId
  const vinOverride =
    vin === undefined ? (sameLocation ? prev?.vinOverride : undefined) : vin.trim() || undefined
  const settings = await getSettings()
  const out: VosErrors = {
    dumpId,
    locationId: dump.locationId,
    fetchedAt: nowIso(),
    vinOverride,
    robot: null,
    faults: []
  }
  try {
    const c = connOrThrow(settings, dump.locationId)
    const robot = vinOverride ? { vin: vinOverride } : await findRobot(c, dump)
    if (!robot) {
      const by = [
        dump.ip && t('IP {ip}', { ip: dump.ip }),
        dump.robot.robotCode && t('code {code}', { code: dump.robot.robotCode })
      ]
      throw new Error(
        t('No robot in VOS with {what}. Enter its VIN below.', {
          what: by.filter(Boolean).join(t(' or ')) || t('this IP')
        })
      )
    }
    out.robot = robot
    const r = await fetchFaults(c, robot.vin, dump, settings.vosHoursBefore)
    out.faults = r.faults
    if (r.total !== null) out.total = r.total
    if (r.truncated) out.truncated = true
    await writeJson(rawResponseFile(dumpId), r.firstPage)
  } catch (e) {
    out.error =
      e instanceof VosCertError
        ? t(
            "The VOS server's certificate is not trusted yet. Run Test connection in Locations to review and trust it."
          )
        : errMsg(e)
    if (prev && sameLocation && (!out.robot || prev.robot?.vin === out.robot.vin)) {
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

// ---------------------------------------------------------------- VOS errors page: browse & download

function connOrThrow(s: Settings, locationId?: string): Conn {
  const loc = resolveLocation(s, locationId)
  const c = connFromLocation(s, loc.id)
  if (!c)
    throw new Error(
      t('VOS is not set up for {name}. Add the server in Locations.', { name: loc.name })
    )
  return c
}

/**
 * What a WebSocket to a location's VOS server needs (src/main/phone/robotLink.ts): its address with
 * `query` and a login token added (VOS's apps put the token in the query), and the certificate
 * fingerprint the user trusted for it. `fresh` signs in again, after the server refused the token.
 */
export async function socketTarget(
  locationId: string,
  path: string,
  query: Record<string, string>,
  fresh = false
): Promise<{ url: string; secure: boolean; host: string; port: number; fingerprint: string }> {
  const c = connOrThrow(await getSettings(), locationId)
  const token = await getToken(c, fresh)
  const secure = c.protocol === 'https'
  const q = new URLSearchParams({ ...query, token })
  const port = Number(/:(\d+)$/.exec(c.server)?.[1]) || (secure ? 443 : 80)
  return {
    url: `${secure ? 'wss' : 'ws'}://${c.server}${path}?${q}`,
    secure,
    host: hostOf(c.server),
    port,
    fingerprint: c.fingerprint
  }
}

/** The port of a robot's agent, which VOS's proxy reaches for its IPU tools. */
export const AGENT_PORT = '8080'

/**
 * GET a path of a robot's port 8080 through VOS's proxy (/proxy/agvproxy<path>?ip=<robot>&port=8080):
 * the robot's own answer, not VOS's {success, data}.
 */
async function robotGet(
  locationId: string,
  ip: string,
  path: string,
  timeoutMs = TIMEOUT_MS
): Promise<unknown> {
  const c = connOrThrow(await getSettings(), locationId)
  return authed(c, (t) =>
    post(c, `/proxy/agvproxy${path}`, { ip, port: AGENT_PORT }, t, 'GET', timeoutMs)
  )
}

/**
 * GET a path of a robot's agent through VOS's proxy, as VOS's IPU tool does
 * (/proxy/agvproxy/agent<path>?ip=<robot>&port=8080): the agent's own answer, not VOS's
 * {success, data}.
 */
export async function agentGet(locationId: string, ip: string, path: string): Promise<unknown> {
  return robotGet(locationId, ip, `/agent${path}`)
}

/** A robot's path map and optional floor QR codes, as VOS's Standalone Tool 9.0 fetches them. */
export async function getPathMap(
  locationId: string,
  ip: string
): Promise<{ path: unknown; map: unknown | null }> {
  const [path, map] = await Promise.all([
    robotGet(locationId, ip, '/walle/path.json', 60e3),
    robotGet(locationId, ip, '/walle/map.json', 60e3).catch(() => null)
  ])
  return { path, map }
}

/** Every robot VOS lists at a location (up to FLEET_INFO_MAX_PAGES pages). */
export async function listAllRobots(locationId?: string): Promise<VosRobot[]> {
  const c = connOrThrow(await getSettings(), locationId)
  return (await fetchAllRobotsInfo(c)).map(toRobot).filter((r) => r.vin || r.ip)
}

/** Robots VOS lists for a search text (IP, robot code or VIN; '' lists the first ones). */
export async function listRobots(keyword: string, locationId?: string): Promise<VosRobot[]> {
  const c = connOrThrow(await getSettings(), locationId)
  const b = await call(c, '/faas/sys/getRobotsInfo', {
    pageNumber: 1,
    pageSize: 100,
    keyword: keyword.trim()
  })
  return rowsOf(b)
    .filter(isRec)
    .map(toRobot)
    .filter((r) => r.vin)
}

/** A robot's errors active at any point in a time window, newest first. */
export async function getErrorRange(q: VosErrorRangeQuery): Promise<VosErrorRange> {
  const c = connOrThrow(await getSettings(), q.locationId)
  const from = wallToMs(q.from)
  const to = wallToMs(q.to)
  if (from === null || to === null || from >= to) throw new Error('Invalid time window')
  const name = q.keyword?.trim() ?? ''
  if (q.fresh) {
    const prefix = `${c.locationId}|${c.protocol}://${c.server}|${c.user}|${q.vin}|${name}|`
    for (const k of pageCache.keys()) if (k.startsWith(prefix)) pageCache.delete(k)
  }
  const r = await fetchBetween(c, q.vin, from, to, { name, cache: true })
  return { faults: r.faults, total: r.total, truncated: r.truncated }
}

const safeFileName = (s: string): string =>
  [...s]
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
    .join('')
    .replace(/[. ]+$/, '')
    .trim()

/** File name from a Content-Disposition header, made safe for Windows; '' when there is none. */
function dispositionName(cd: string | null): string {
  if (!cd) return ''
  const m =
    /filename\*\s*=\s*(?:[\w-]+'[^']*')?("?)([^";]+)\1/i.exec(cd) ??
    /filename\s*=\s*("?)([^";]+)\1/i.exec(cd)
  if (!m) return ''
  let name = m[2].trim()
  try {
    name = decodeURIComponent(name)
  } catch {
    // keep it as sent
  }
  return safeFileName(basename(name.replace(/\\/g, '/')))
}

/** Creates `<dir>/<name>.part` (or "<name> (n)" when taken) exclusively, for the download. */
async function createUnique(
  dir: string,
  name: string
): Promise<{ file: string; part: string; fh: FileHandle }> {
  // "x.tar (1).gz" would no longer read as an archive: number before the whole ".tar.gz"
  const ext = /\.tar\.(gz|xz|bz2)$/i.exec(name)?.[0] ?? extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 0; ; i++) {
    const file = join(dir, i ? `${stem} (${i})${ext}` : name)
    if (await exists(file)) continue
    try {
      return { file, part: `${file}.part`, fh: await fsp.open(`${file}.part`, 'wx') }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
}

const downloads = new Map<string, Promise<VosDownload>>()

/**
 * Downloads the error log VOS captured for a fault (the Robot Logs app's "Download log") into the
 * Downloads folder. Progress is broadcast as 'vos:download' (key, bytes, total bytes or 0).
 */
export function downloadErrorLog(req: VosErrorLogRequest): Promise<VosDownload> {
  const key = errorLogKey(req.robot.vin, req.fault)
  const dedupe = `${req.locationId ?? ''}|${key}`
  const running = downloads.get(dedupe)
  if (running) return running
  const p = doDownload(req, key).finally(() => downloads.delete(dedupe))
  downloads.set(dedupe, p)
  return p
}

async function doDownload(
  { robot, fault, locationId }: VosErrorLogRequest,
  key: string
): Promise<VosDownload> {
  if (fault.logId === undefined) {
    throw new Error(t('No error log id for this row. Refresh the list, then try again.'))
  }
  const c = connOrThrow(await getSettings(), locationId)
  let no = robot.no ?? fault.robotNo
  if (no === undefined) {
    const b = await call(c, '/faas/sys/getRobotsInfo', {
      pageNumber: 1,
      pageSize: 50,
      keyword: robot.vin
    })
    no = rowsOf(b)
      .filter(isRec)
      .map(toRobot)
      .find((r) => r.vin === robot.vin)?.no
  }
  if (no === undefined) {
    throw new Error(
      t('VOS gave no robot number for VIN {vin}, which the download needs', { vin: robot.vin })
    )
  }
  const when = (fault.startTime ?? '').slice(0, 19).replace(/[: ]/g, '-')
  const fallback = safeFileName(`${robot.code || robot.vin}_${fault.code || 'error'}_${when}.zip`)
  return saveFile(
    c,
    '/faas/logback/download',
    { no, errorId: fault.logId },
    fallback,
    'error log',
    key
  )
}

/**
 * POSTs to an endpoint that answers with a file (or a JSON error) and streams it into `dir` (default
 * the Downloads folder) under the server's file name (else `fallback`). With `key`, progress is
 * broadcast as 'vos:download' (key, bytes, total bytes or 0).
 */
async function saveFile(
  c: Conn,
  path: string,
  body: unknown,
  fallback: string,
  what: string,
  key?: string,
  stallMs = DOWNLOAD_STALL_MS,
  dir = app.getPath('downloads')
): Promise<VosDownload> {
  return authed(c, async (token) => {
    const ctrl = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const arm = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => ctrl.abort(), stallMs)
    }
    arm()
    try {
      const res = await request(c, path, body, token, ctrl.signal, stallMs)
      const type = res.headers.get('content-type') ?? ''
      const stream = res.body
      if (/json/i.test(type) || !stream) {
        // VOS answers errors (e.g. the log was already cleaned up) as JSON
        let answer: unknown = null
        try {
          answer = JSON.parse(await res.text())
        } catch {
          // not JSON: unwrap reports an unexpected answer
        }
        unwrap(answer, `VOS ${what}`)
        throw new Error(t('VOS answered without a file'))
      }
      let name = dispositionName(res.headers.get('content-disposition')) || fallback
      // "gzip" before "zip", which it contains
      if (!extname(name) && /gzip/i.test(type)) name += '.tar.gz'
      else if (!extname(name) && /zip/i.test(type)) name += '.zip'
      await fsp.mkdir(dir, { recursive: true })
      const { file, part, fh } = await createUnique(dir, name)
      const total = Number(res.headers.get('content-length')) || 0
      let got = 0
      let sentAt = 0
      try {
        const reader = stream.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          arm()
          await fh.write(value)
          got += value.length
          if (key && Date.now() - sentAt > 250) {
            sentAt = Date.now()
            broadcast('vos:download', key, got, total)
          }
        }
        await fh.close()
        if (got === 0) throw new Error(t('VOS sent an empty file'))
      } catch (e) {
        await fh.close().catch(() => undefined)
        await fsp.rm(part, { force: true })
        if (!ctrl.signal.aborted) throw e
        throw new Error(`VOS stopped sending the ${what} (nothing for ${stallMs / 1000} s)`, {
          cause: e
        })
      }
      await fsp.rename(part, file)
      return { file, bytes: got }
    } finally {
      clearTimeout(timer)
    }
  })
}

// ---------------------------------------------------------------- robot logs around a time
// The Robot Logs app's "Download": the robot's own logs (program, basic info, system) between two
// times, collected from the robot through its agent.
//   GET  /faas/log/getLogModules  ?no=<robot no>  -> {success, data: [module]}  (two formats, below)
//   POST /faas/log/downLog        {nos: [no], startTime, midTime, endTime, dirPath: [module value],
//                                  modules: [{module_name, sub_module_name: [...]}], fromTz}
//                                  -> <ip>_<yymmddhhmmss>.tar.gz (the time asked for)

/** Collecting logs from the robot can take a while before VOS sends the first byte. */
const ROBOT_LOGS_STALL_MS = 10 * 60e3
/** Shown with t(). */
const MODULE_GROUPS: Record<number, string> = {
  0: tl('Program logs'),
  1: tl('Robot basic info'),
  2: tl('System logs')
}

/** The robot's VOS number (which the log endpoints take), from its VOS number or IP. */
async function robotNo(c: Conn, r: VosLogTarget): Promise<string | number> {
  if (r.no !== undefined && r.no !== '') return r.no
  if (!r.ip) throw new Error(t('Neither a robot number nor an IP to find the robot in VOS'))
  const b = await call(c, '/faas/sys/getRobotsInfo', { pageNumber: 1, pageSize: 50, keyword: r.ip })
  const no = rowsOf(b)
    .filter(isRec)
    .map(toRobot)
    .find((x) => x.ip === r.ip)?.no
  if (no === undefined)
    throw new Error(t("No robot with IP {ip} in VOS's robot list", { ip: r.ip }))
  return no
}

/** The log modules a robot offers, grouped as VOS shows them. */
export async function getLogModules(target: VosLogTarget): Promise<VosLogModules> {
  const c = connOrThrow(await getSettings(), target.locationId)
  const no = await robotNo(c, target)
  const b = await call(c, '/faas/log/getLogModules', { no }, { method: 'GET' })
  const rows = rowsOf(b).filter(isRec)
  const groups = new Map<number, VosLogModules['groups'][number]>()
  const add = (type: unknown, item: VosLogModules['groups'][number]['items'][number]): void => {
    const kind = Number.isFinite(Number(type)) && type !== null && type !== '' ? Number(type) : -1
    const g = groups.get(kind) ?? {
      label: MODULE_GROUPS[kind] ? t(MODULE_GROUPS[kind]) : t('Other'),
      items: []
    }
    g.items.push(item)
    groups.set(kind, g)
  }
  for (const r of rows) {
    if (Array.isArray(r.sub_module_name)) {
      // older agents: modules with sub-modules; value "<module>$$<sub-module>"
      const subs = r.sub_module_name.filter(isRec)
      const type = subs[0]?.moduleType
      for (const sub of subs) {
        const name = str(sub.submodule_name)
        add(type, {
          value: `${str(r.module_name)}$$${name}`,
          label: `${str(r.module_name)}: ${name}`,
          image: str(sub.file_type) === 'image'
        })
      }
    } else {
      // newer agents: one row per module; value = its directory
      const value = str(r.dirPath)
      if (!value) continue
      add(r.moduleType, {
        value,
        label: str(r.moduleName) || value,
        image: str(r.fileType) === 'image'
      })
    }
  }
  const order = [0, 1, 2, -1]
  return {
    no,
    groups: [...groups.entries()]
      .sort((a, b) => ((order.indexOf(a[0]) + 10) % 10) - ((order.indexOf(b[0]) + 10) % 10))
      .map(([, g]) => g)
  }
}

const pad2 = (n: number): string => String(n).padStart(2, '0')
/** wallToMs scale -> "YYYY-MM-DD HH:mm:ss". */
const wallText = (ms: number): string => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

/**
 * The robot's logs from `minutes` before to `minutes` after `at`, saved into the Downloads folder
 * (as the Robot Logs app's Download), or `opts.dir`. Progress is broadcast as 'vos:download' with
 * `req.key`. `opts.stallMs`: how long VOS may send nothing before the download is given up.
 */
export async function downloadRobotLogs(
  req: VosRobotLogRequest,
  opts: { dir?: string; stallMs?: number } = {}
): Promise<VosDownload> {
  const c = connOrThrow(await getSettings(), req.locationId)
  const mid = wallToMs(req.at)
  if (mid === null) throw new Error(`Not a time: ${req.at}`)
  const minutes = Math.min(15, Math.max(1, Math.round(req.minutes)))
  if (!req.modules.length) throw new Error(t('Choose at least one module'))
  const no = await robotNo(c, req)
  // as the Robot Logs app: "<module>$$<sub>" values grouped by module (directory values as they are)
  const byModule = new Map<string, (string | undefined)[]>()
  for (const v of req.modules) {
    const [mod, sub] = v.split('$$')
    byModule.set(mod, [...(byModule.get(mod) ?? []), sub])
  }
  const body = {
    nos: [no],
    startTime: wallText(mid - minutes * 60e3),
    midTime: wallText(mid),
    endTime: wallText(mid + minutes * 60e3),
    dirPath: req.modules,
    modules: [...byModule].map(([module_name, sub_module_name]) => ({
      module_name,
      sub_module_name
    })),
    fromTz: Intl.DateTimeFormat().resolvedOptions().timeZone
  }
  const d = new Date(mid)
  const stamp = `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}_${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}`
  // VOS names the file itself (<ip>_<yymmddhhmmss>.tar.gz); this is for an answer without a name
  const fallback = safeFileName(`${req.label}_${stamp}_±${minutes}min.tar.gz`)
  return saveFile(
    c,
    '/faas/log/downLog',
    body,
    fallback,
    'robot logs',
    req.key,
    opts.stallMs ?? ROBOT_LOGS_STALL_MS,
    opts.dir
  )
}

// ---------------------------------------------------------------- event trace (all robots)
// The VOS Statistical Report app's "Event Trace": faults, VOS operations and hardware events
// (e-stop, safety bumper, buttons...) of many robots on one timeline.
//   POST /faas/sys/allip               -> {success, data: [{ip, code, type, subType}]}
//   POST /faas/nreport/event-trace     {startTime, endTime (epoch ms), agvs: [ip] ([] = all),
//                                       eventSource?, behavior?, pageNumber, pageSize}
//                                      -> {success, data: [event], total, statistics}
//   POST /faas/event-timeline/export   the same filters without paging -> xlsx
// Servers older than VOS 1.4.0 have no Event Trace and answer both with HTTP 404; their version:
//   GET  /faas/sys/program/versions    -> {success, data: {server, agent: [...]}}

const EVENT_PAGE_SIZE = 50

/** First VOS server version with the Event Trace. */
const EVENT_TRACE_SINCE = '1.4.0'
/** A server found without the Event Trace is asked again after this long (it may be upgraded). */
const NO_EVENT_TRACE_RECHECK_MS = 10 * 60e3

/** Servers found without the Event Trace, by `<locationId>|<server>`. */
const noEventTrace = new Map<string, { at: number; info: VosEventTraceMissing }>()
const serverKey = (c: Conn): string => `${c.locationId}|${c.protocol}://${c.server}`

/** The VOS server's version (as the VOS app's About shows it); undefined when it doesn't say. */
async function serverVersionOf(c: Conn): Promise<string | undefined> {
  try {
    const b = await call(c, '/faas/sys/program/versions', undefined, { method: 'GET' })
    const d = isRec(b.data) ? b.data : {}
    const v = Array.isArray(d.server) ? d.server[0] : d.server
    const s = isRec(v) ? firstStr(v.version, v.name) : str(v)
    return /\d+(?:\.\d+)+/.exec(s)?.[0]
  } catch {
    return undefined
  }
}

/** Set when this server was found without the Event Trace a short while ago. */
function knownNoEventTrace(c: Conn): VosEventTraceMissing | undefined {
  const m = noEventTrace.get(serverKey(c))
  return m && Date.now() - m.at < NO_EVENT_TRACE_RECHECK_MS ? m.info : undefined
}

/** Remembers that this server answered an Event Trace call with 404. */
async function markNoEventTrace(c: Conn): Promise<VosEventTraceMissing> {
  const info: VosEventTraceMissing = {
    since: EVENT_TRACE_SINCE,
    serverVersion: await serverVersionOf(c)
  }
  noEventTrace.set(serverKey(c), { at: Date.now(), info })
  return info
}

const FLEET_INFO_MAX_PAGES = 20

/** Every robot from /faas/sys/getRobotsInfo (paged), for model fields /faas/sys/allip leaves out. */
async function fetchAllRobotsInfo(c: Conn): Promise<Rec[]> {
  const first = await call(c, '/faas/sys/getRobotsInfo', {
    pageNumber: 1,
    pageSize: PAGE_SIZE,
    keyword: ''
  })
  const rows = rowsOf(first).filter(isRec)
  const total = totalOf(first)
  if (!rows.length || total === null || rows.length >= total) return rows
  const pages = Math.min(FLEET_INFO_MAX_PAGES, Math.ceil(total / rows.length))
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) =>
      call(c, '/faas/sys/getRobotsInfo', {
        pageNumber: i + 2,
        pageSize: PAGE_SIZE,
        keyword: ''
      }).then((b) => rowsOf(b).filter(isRec))
    )
  )
  return [...rows, ...rest.flat()]
}

/** Robots whose Error History is read at once for a whole fleet. */
const FLEET_ERRORS_PARALLEL = 4

/**
 * Reads the Error History of `robots` with `read`, a few at a time, and hands each one's errors to
 * `done` as they come (or why they couldn't be read). Robots can share a VIN, which VOS keeps one
 * history for: it is read once, and handed over with all of them. `stopped`: read no more.
 */
async function eachHistory<F extends VosFault>(
  robots: VosRobot[],
  read: (vin: string) => Promise<FaultPage<F>>,
  done: (robots: VosRobot[], page: FaultPage<F> | null, error: unknown) => void,
  stopped: () => boolean = () => false
): Promise<void> {
  const queue = [...byVin(robots)]
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next && !stopped(); next = queue.shift()) {
      const [vin, sharing] = next
      try {
        done(sharing, await read(vin), null)
      } catch (e) {
        done(sharing, null, e)
      }
    }
  }
  await Promise.all(Array.from({ length: FLEET_ERRORS_PARALLEL }, worker))
}

/** The robots by VIN, which several can share. */
function byVin(robots: VosRobot[]): Map<string, VosRobot[]> {
  const out = new Map<string, VosRobot[]>()
  for (const r of robots) if (r.vin) out.set(r.vin, [...(out.get(r.vin) ?? []), r])
  return out
}

/** Which of the robots sharing a VIN an error is from: each error carries its robot's VOS number. */
function robotOf(sharing: VosRobot[], f: VosFault): VosRobot {
  const no = f.robotNo === undefined ? '' : String(f.robotNo)
  return sharing.find((r) => no && String(r.no ?? '') === no) ?? sharing[0]
}

/**
 * Every robot's errors active at some point between two instants (epoch ms), from each robot's own
 * Error History: for VOS servers without the event trace (older than 1.4.0). VOS's Error History
 * search does not filter by fault code, so each robot's window is read whole. `robots` counts the
 * histories read: robots sharing a VIN have one.
 */
export async function getFleetErrors(
  locationId: string | undefined,
  from: number,
  to: number
): Promise<{
  robots: number
  failed: number
  truncated: boolean
  faults: { robot: VosRobot; fault: VosFault }[]
}> {
  const c = connOrThrow(await getSettings(), locationId)
  const robots = (await fetchAllRobotsInfo(c)).map(toRobot)
  // fetchBetween compares on this computer's clock, which VOS times are shown on
  const lower = wallMsOf(new Date(from))
  const upper = wallMsOf(new Date(to))
  const faults: { robot: VosRobot; fault: VosFault }[] = []
  let failed = 0
  let truncated = false
  await eachHistory(
    robots,
    (vin) => fetchBetween(c, vin, lower, upper, { cache: true }),
    (sharing, page) => {
      if (!page) failed++
      if (page?.truncated) truncated = true
      for (const fault of page?.faults ?? []) faults.push({ robot: robotOf(sharing, fault), fault })
    }
  )
  return { robots: byVin(robots).size, failed, truncated, faults }
}

/** The error map being read at each location: a newer one ends the one before it. */
const mapReads = new Map<string, symbol>()

/**
 * Every robot's errors that started in the window, for the error map: each error once, as VOS
 * groups them (its Spatial Distribution counts them the same way). From each robot's own Error
 * History, which every VOS version has. 'vos:errorMapProgress' (location id, histories read, all of
 * them) reports progress. Null when another read of the same location took over.
 */
export async function getErrorMap(q: VosErrorMapQuery): Promise<VosErrorMap | null> {
  const c = connOrThrow(await getSettings(), q.locationId)
  if (!(q.from < q.to)) throw new Error('Invalid time window')
  const id = c.locationId
  const mine = Symbol(id)
  mapReads.set(id, mine)
  const stopped = (): boolean => mapReads.get(id) !== mine
  try {
    if (q.fresh) {
      for (const k of pageCache.keys()) if (k.startsWith(`${id}|`)) pageCache.delete(k)
    }
    const info = fetchAllRobotsInfo(c)
    // without the kinds and categories, the map only lacks their filters
    const [rows, fleet] = await Promise.all([
      info,
      fleetRobots(c, info).catch((): VosFleetRobot[] => [])
    ])
    const byIp = new Map(fleet.map((r) => [r.ip, r]))
    const byCode = new Map(fleet.map((r) => [r.code, r]))
    const listed = rows.map(toRobot).filter((r) => r.vin)
    const indexOf = new Map(listed.map((r, i) => [r, i]))
    const out: VosErrorMap = {
      locationId: id,
      from: q.from,
      to: q.to,
      readAt: Date.now(),
      robots: listed.map((robot): VosMapRobot => {
        const f = byIp.get(robot.ip ?? '') ?? (robot.code ? byCode.get(robot.code) : undefined)
        return { robot, kind: f?.kind, type: f?.type, subType: f?.subType }
      }),
      errors: [],
      codes: {},
      failed: [],
      truncated: []
    }

    const lower = wallMsOf(new Date(q.from))
    const upper = wallMsOf(new Date(q.to))
    const all = byVin(listed).size
    let read = 0
    broadcast('vos:errorMapProgress', id, read, all)
    await eachHistory(
      listed,
      (vin) =>
        pageBetween(c, vin, lower, upper, { cache: true }, (p) => p.filter(isRec).map(toGroup)),
      (sharing, page, error) => {
        if (stopped()) return
        for (const { related, ...fault } of page?.faults ?? []) {
          const at = faultInstants(fault)?.[0]
          // the page also holds errors that started before the window and lasted into it
          if (at === undefined || at < q.from || at > q.to) continue
          const robot = indexOf.get(robotOf(sharing, fault)) ?? 0
          out.errors.push({ robot, at, fault, related: [...new Set(related.map((f) => f.code))] })
          for (const f of [fault, ...related]) if (f.code) out.codes[f.code] ||= f.desc
        }
        for (const r of sharing) {
          const robot = indexOf.get(r) ?? 0
          if (!page) out.failed.push({ robot, error: errMsg(error) })
          if (page?.truncated) out.truncated.push(robot)
        }
        broadcast('vos:errorMapProgress', id, ++read, all)
      },
      stopped
    )
    if (stopped()) return null
    // nothing could be read at all: say why, rather than show a map without errors
    if (listed.length && out.failed.length === listed.length) throw new Error(out.failed[0].error)
    out.errors.sort((a, b) => b.at - a.at)
    return out
  } finally {
    if (!stopped()) mapReads.delete(id)
  }
}

/** Every robot VOS knows, with IP, bot kind (e.g. M5, C56) and categories (for event trace filters). */
export async function listFleetRobots(locationId?: string): Promise<VosFleetRobot[]> {
  const c = connOrThrow(await getSettings(), locationId)
  return fleetRobots(
    c,
    fetchAllRobotsInfo(c).catch(() => [])
  )
}

/** The robots of /faas/sys/allip, with what their getRobotsInfo rows (`info`) add. */
async function fleetRobots(c: Conn, info: Promise<Rec[]>): Promise<VosFleetRobot[]> {
  const [b, infoRows] = await Promise.all([call(c, '/faas/sys/allip', undefined), info])
  const byIp = new Map<string, Rec>()
  const byCode = new Map<string, Rec>()
  for (const r of infoRows) {
    const ip = str(r.ip)
    const code = str(r.code)
    if (ip) byIp.set(ip, r)
    if (code) byCode.set(code, r)
  }
  const all = rowsOf(b).filter(isRec)
  const categories = new Set<string>()
  for (const r of all) {
    for (const v of [str(r.type), str(r.subType ?? r.sub_type)]) {
      if (v) categories.add(v.toUpperCase())
    }
  }
  return all
    .map((r) => {
      const ip = str(r.ip)
      const info = byIp.get(ip) ?? (str(r.code) ? byCode.get(str(r.code)) : undefined)
      const code = str(r.code) || str(info?.code) || undefined
      const type = str(r.type) || undefined
      const subType = str(r.subType ?? r.sub_type) || undefined
      const kind = botKindOf(
        {
          code,
          modelName: firstStr(
            r.robotTypeName,
            r.robot_type_name,
            info?.robotTypeName,
            info?.robot_type_name,
            info?.typeName,
            info?.type_name
          ),
          model: firstStr(
            info?.model,
            info?.agvModel,
            info?.robotTypeCode,
            info?.robot_type_code,
            info?.typeCode,
            info?.type_code,
            info?.type
          ),
          type,
          subType
        },
        categories
      )
      return { ip, code, kind, type, subType }
    })
    .filter((r) => r.ip)
}

/** The first non-empty value, as text. */
function firstStr(...vals: unknown[]): string {
  for (const v of vals) {
    const s = str(v)
    if (s) return s
  }
  return ''
}

/** Seconds, milliseconds or a date string -> epoch ms (0 when unknown). */
function epochOf(v: unknown): number {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  if (Number.isFinite(n)) return n > 0 && n < 1e12 ? n * 1000 : n
  const t = Date.parse(str(v))
  return Number.isNaN(t) ? 0 : t
}

/** One event, normalized the way the VOS Event Trace does it. */
function toEvent(r: Rec): VosEvent {
  const raw = firstStr(r.type, r.eventType).toUpperCase()
  const id = firstStr(r.id, r.eventId) || `${str(r.time)}-${str(r.robotIp)}`
  const kind: VosEventKind =
    raw === 'FAULT'
      ? id.endsWith(':end')
        ? 'faultEnd'
        : 'fault'
      : raw === 'FAULT_START'
        ? 'fault'
        : raw === 'FAULT_RECOVERY'
          ? 'faultEnd'
          : raw === 'BUTTON' || raw === 'HARDWARE'
            ? 'hardware'
            : 'operation'
  const content = firstStr(r.content, r.description, r.eventContent, r.action) || '-'
  const coord = isRec(r.coordinate) ? r.coordinate : null
  return {
    id,
    kind,
    time: epochOf(r.time ?? r.eventTime ?? r.timestamp),
    content,
    behavior:
      firstStr(r.action, r.behavior, r.operation, r.actionDescription) ||
      (kind === 'hardware' ? content : ''),
    robotCode: firstStr(r.robotCode, r.robot_code) || undefined,
    robotIp: firstStr(r.robotIp, r.robot_ip, r.agvIp, r.agv_ip),
    robotType: firstStr(r.robotType, r.robot_type) || undefined,
    robotSubType: firstStr(r.robotSubType, r.robot_sub_type) || undefined,
    operator: firstStr(r.operator, r.trigger, r.operatorName) || undefined,
    result: str(r.result) || undefined,
    x: coord ? str(coord.x) || undefined : undefined,
    y: coord ? str(coord.y) || undefined : undefined,
    duration: str(r.duration) || undefined,
    count: Number(r.aggregateCount) > 1 ? Number(r.aggregateCount) : 1
  }
}

function eventFilters(q: VosEventQuery): Rec {
  return {
    startTime: q.from,
    endTime: q.to,
    agvs: q.ips,
    eventSource: q.source || undefined,
    behavior: q.behavior?.trim() || undefined
  }
}

/**
 * One page (50 events) of the event trace, in VOS's order. A server without the Event Trace gives
 * an empty page with `missing` set.
 */
export async function getEvents(q: VosEventQuery): Promise<VosEventPage> {
  const c = connOrThrow(await getSettings(), q.locationId)
  const page = Math.max(1, Math.floor(q.page) || 1)
  const empty = (missing: VosEventTraceMissing): VosEventPage => ({
    events: [],
    page,
    pageSize: EVENT_PAGE_SIZE,
    total: 0,
    faults: null,
    others: null,
    missing
  })
  const known = knownNoEventTrace(c)
  if (known) return empty(known)
  let b: Rec
  try {
    b = await call(c, '/faas/nreport/event-trace', {
      ...eventFilters(q),
      pageNumber: page,
      pageSize: EVENT_PAGE_SIZE
    })
  } catch (e) {
    if (e instanceof VosNotFoundError) return empty(await markNoEventTrace(c))
    throw e
  }
  const events = rowsOf(b).filter(isRec).map(toEvent)
  const st = isRec(b.statistics) ? b.statistics : null
  const num = (v: unknown): number | null =>
    v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)
  return {
    events,
    page: num(b.pageNumber) ?? page,
    pageSize: num(b.pageSize) ?? EVENT_PAGE_SIZE,
    total: num(b.total ?? b.totalCount ?? st?.total_count) ?? events.length,
    faults: st ? num(st.fault_count) : null,
    others: st ? (num(st.operation_count) ?? 0) + (num(st.hardware_count) ?? 0) : null
  }
}

/** The event trace as VOS exports it (xlsx), saved into the Downloads folder. */
export async function exportEvents(q: VosEventQuery): Promise<VosDownload> {
  const c = connOrThrow(await getSettings(), q.locationId)
  const known = knownNoEventTrace(c)
  if (known) throw new Error(eventTraceMissingText(known, t))
  const d = new Date()
  const p2 = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`
  try {
    return await saveFile(
      c,
      '/faas/event-timeline/export',
      eventFilters(q),
      `Event Trace_${stamp}.xlsx`,
      'event export'
    )
  } catch (e) {
    if (e instanceof VosNotFoundError) {
      throw new Error(eventTraceMissingText(await markNoEventTrace(c), t), { cause: e })
    }
    throw e
  }
}

// ---------------------------------------------------------------- auto-fetch for new dumps

let queue: Promise<void> = Promise.resolve()

async function autoFetch(ids: string[]): Promise<void> {
  const settings = await getSettings()
  if (!settings.vosAutoFetch) return
  for (const id of ids) {
    const dump = await getDump(id)
    if (!dump || (await getDumpErrors(id))) continue
    if (!connFromLocation(settings, dump.locationId)) continue
    const collected = collectedEpoch(dump)
    if (collected !== null && Date.now() - collected > AUTO_FETCH_MAX_AGE_DAYS * 86400e3) continue
    queue = queue.then(async () => {
      await runJob('vos', t('VOS errors for {name}', { name: dump.name }), async () => {
        const r = await fetchDumpErrors(id)
        if (r.error) throw new Error(r.error)
      })
    })
  }
}

export function initVos(): void {
  onNewDumps((ids) => void autoFetch(ids))
}
