import { createHash } from 'crypto'
import { promises as fsp } from 'fs'
import { basename, dirname, join, relative, sep } from 'path'
import type { Dump, Job, LibraryState, Settings } from '../shared/types'
import { t } from '../shared/i18n'
import { DUMP_MEDIA_DIR, mediaKind } from '../shared/media'
import { ptsTimeZone } from '../shared/timezone'
import { detectType, getRobotTypes } from './robotTypes'
import { getSettings, resolveLocation } from './settings'
import { extractArchive } from './tar'
import {
  broadcast,
  errMsg,
  exists,
  formatBytes,
  isInside,
  moveFile,
  nowIso,
  paths,
  readJson,
  shortId,
  writeJson
} from './util'

/** Files that mark the root folder of a robot log dump. */
const MARKER_FILES = ['params-v9.json', 'versions-v9.csv', 'uptime.log']
/** Module folders found in the inner part of a dump. */
const MODULE_DIRS = new Set([
  'nav_client',
  'nav_process',
  'mcu_logger',
  'camera_server_ipu',
  'fusion_server',
  'error_mapper',
  'obstacle_driver_logs',
  'map_service',
  'msg_broker',
  'le_system',
  'lidar_driver',
  'qslam_a',
  'qslam_m'
])
const ARCHIVE_RE = /\.(tar\.gz|tgz|tar\.xz|tar\.bz2|tar|7z|zip)$/i
/** A folder named by the robot's IP and collection time, e.g. 10.0.0.15_261122112500. */
export const DUMP_NAME_RE = /^(\d{1,3}(?:\.\d{1,3}){3})_(\d{12})$/
const MAX_DEPTH = 6

interface StoredLibrary {
  dumps: Record<string, Dump>
  /** archive path (lower-case) -> folder it was extracted to */
  extracted: Record<string, string>
  /** Folders indexed in place (imported without copying). */
  linked: string[]
  /** Linked folder path (lower-case) -> location id it was added for. */
  linkedLocations: Record<string, string>
  /** Dump paths (lower-case) the user removed from the list. */
  hidden: string[]
}

const file = (): string => join(paths.data, 'library.json')
let lib: StoredLibrary | null = null
let scanning = false
/** The scan running now, and one more after it that everyone asking meanwhile shares. */
let scan: Promise<void> | null = null
let nextScan: Promise<void> | null = null
const jobs: Job[] = []
const newDumpListeners: ((ids: string[]) => void)[] = []

/** Called after a scan with the ids of dumps that weren't in the library before. */
export function onNewDumps(listener: (ids: string[]) => void): void {
  newDumpListeners.push(listener)
}

async function load(): Promise<StoredLibrary> {
  if (!lib) {
    lib = await readJson<StoredLibrary>(file(), {
      dumps: {},
      extracted: {},
      linked: [],
      linkedLocations: {},
      hidden: []
    })
    lib.linked ??= []
    lib.linkedLocations ??= {}
    lib.hidden ??= []
    lib.extracted ??= {}
    const settings = await getSettings()
    const valid = new Set(settings.locations.map((x) => x.id))
    const fallback = settings.locations[0].id
    // Drop the retired `group` field and backfill `locationId` on dumps saved by older versions.
    for (const d of Object.values(lib.dumps)) {
      delete (d as Dump & { group?: string }).group
      if (!d.locationId || !valid.has(d.locationId)) d.locationId = fallback
    }
  }
  return lib
}

async function save(): Promise<void> {
  if (lib) await writeJson(file(), lib)
}

export async function getLibrary(): Promise<LibraryState> {
  const l = await load()
  const dumps = Object.values(l.dumps).sort((a, b) =>
    (b.collectedAt ?? b.addedAt).localeCompare(a.collectedAt ?? a.addedAt)
  )
  return { dumps, hiddenCount: l.hidden.length, scanning }
}

export async function getDump(id: string): Promise<Dump | undefined> {
  return (await load()).dumps[id]
}

// ---------------------------------------------------------------- jobs

export function getJobs(): Job[] {
  return jobs
}

export function clearFinishedJobs(): void {
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].status !== 'running') jobs.splice(i, 1)
  broadcast('jobs:changed', jobs)
}

/** Aborts the running cancellable jobs, by job id. */
const cancellers = new Map<string, AbortController>()
/** When each running job last told the windows about its progress. */
const progressSentAt = new Map<string, number>()

/**
 * Runs `work` as a job in the jobs list; resolves with the job (status 'done', 'error' or
 * 'cancelled'). A `cancellable` job's work gets a signal that cancelJob aborts: it should stop and
 * throw (an AbortError from a child process started with that signal does).
 */
export async function runJob(
  kind: Job['kind'],
  label: string,
  work: (job: Job, signal: AbortSignal) => Promise<void>,
  opts: { cancellable?: boolean } = {}
): Promise<Job> {
  const job: Job = { id: shortId(), kind, label, status: 'running', startedAt: nowIso() }
  const abort = new AbortController()
  if (opts.cancellable) {
    job.cancellable = true
    cancellers.set(job.id, abort)
  }
  jobs.unshift(job)
  if (jobs.length > 50) jobs.length = 50
  broadcast('jobs:changed', jobs)
  try {
    await work(job, abort.signal)
    job.status = 'done'
  } catch (e) {
    if (abort.signal.aborted) job.status = 'cancelled'
    else {
      job.status = 'error'
      job.error = errMsg(e)
    }
  }
  cancellers.delete(job.id)
  progressSentAt.delete(job.id)
  delete job.cancellable
  delete job.progress
  delete job.detail
  job.finishedAt = nowIso()
  broadcast('jobs:changed', jobs)
  return job
}

/**
 * Sets a running job's progress (0–1, if it knows how far it is) and what it is doing now; the
 * windows hear of it at most twice a second.
 */
export function setJobProgress(job: Job, progress?: number, detail?: string): void {
  if (progress !== undefined) job.progress = Math.min(1, Math.max(0, progress))
  if (detail !== undefined) job.detail = detail
  const now = Date.now()
  if (now - (progressSentAt.get(job.id) ?? 0) < 500) return
  progressSentAt.set(job.id, now)
  broadcast('jobs:changed', jobs)
}

/** How far a job's download is: the bytes it has, of all of them when that is known (else 0). */
export function setDownloadProgress(job: Job, got: number, total: number): void {
  const detail = total
    ? t('{got} of {total}', { got: formatBytes(got), total: formatBytes(total) })
    : formatBytes(got)
  setJobProgress(job, total ? got / total : undefined, detail)
}

/** Moves a running job on to another step ("Extracting…"): no more progress bar, told at once. */
export function setJobStep(job: Job, detail: string): void {
  delete job.progress
  job.detail = detail
  progressSentAt.set(job.id, Date.now())
  broadcast('jobs:changed', jobs)
}

/** Stops a running cancellable job (an export); it ends as 'cancelled'. */
export function cancelJob(id: string): void {
  cancellers.get(id)?.abort()
}

/** Stops every running cancellable job, so no child process outlives the app. */
export function cancelAllJobs(): void {
  for (const c of cancellers.values()) c.abort()
}

// ---------------------------------------------------------------- scanning

/** The dump root folders under `root`. */
async function scanTree(root: string): Promise<string[]> {
  const dumpRoots: string[] = []
  async function walk(dir: string, depth: number): Promise<void> {
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    const names = new Set(entries.map((e) => e.name))
    const moduleCount = entries.filter((e) => e.isDirectory() && MODULE_DIRS.has(e.name)).length
    if (MARKER_FILES.some((m) => names.has(m)) || moduleCount >= 3) {
      dumpRoots.push(dir)
      return
    }
    if (depth >= MAX_DEPTH) return
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue
      await walk(join(dir, e.name), depth + 1)
    }
  }
  await walk(root, 0)
  return dumpRoots
}

function findDeep(obj: unknown, key: string, depth = 0): unknown {
  if (!obj || typeof obj !== 'object' || depth > 6) return undefined
  if (Array.isArray(obj)) {
    for (const v of obj.slice(0, 50)) {
      const r = findDeep(v, key, depth + 1)
      if (r !== undefined) return r
    }
    return undefined
  }
  const rec = obj as Record<string, unknown>
  if (key in rec && (typeof rec[key] === 'string' || typeof rec[key] === 'number')) return rec[key]
  for (const v of Object.values(rec)) {
    const r = findDeep(v, key, depth + 1)
    if (r !== undefined) return r
  }
  return undefined
}

function parseCollected(name: string): { ip?: string; collectedAt?: string } {
  const m = DUMP_NAME_RE.exec(name)
  if (!m) return {}
  const d = m[2]
  return {
    ip: m[1],
    collectedAt: `20${d.slice(0, 2)}-${d.slice(2, 4)}-${d.slice(4, 6)}T${d.slice(6, 8)}:${d.slice(8, 10)}:${d.slice(10, 12)}`
  }
}

type DumpInfo = Pick<
  Dump,
  | 'robot'
  | 'versions'
  | 'modules'
  | 'ip'
  | 'ipSource'
  | 'collectedAt'
  | 'requestedAt'
  | 'utcOffsetMin'
  | 'infoVersion'
  | 'infoMtime'
>

/** Bump when readDumpInfo fills new fields, so dumps already in the library are read again. */
const DUMP_INFO_VERSION = 3

async function readDumpInfo(root: string): Promise<DumpInfo> {
  // the optional fields are listed so a re-read replaces what an older read stored
  const out: DumpInfo = {
    robot: {},
    versions: {},
    modules: [],
    ipSource: undefined,
    collectedAt: undefined,
    requestedAt: undefined,
    utcOffsetMin: undefined,
    infoVersion: DUMP_INFO_VERSION,
    infoMtime: 0
  }
  // ip + collection time from this folder or the nearest ancestor named <ip>_<yymmddhhmmss>
  let probe = root
  for (let i = 0; i < 3; i++) {
    const p = parseCollected(basename(probe))
    if (p.ip) {
      Object.assign(out, p, { ipSource: 'name' })
      break
    }
    probe = dirname(probe)
  }
  const paramsPath = join(root, 'params-v9.json')
  try {
    const st = await fsp.stat(paramsPath)
    out.infoMtime = st.mtimeMs
    const params = JSON.parse(await fsp.readFile(paramsPath, 'utf8'))
    const basic = params['/hardware/basic'] ?? params
    const pick = (k: string): string | undefined => {
      const v = basic?.[k] ?? findDeep(params, k)
      return v === undefined || v === null ? undefined : String(v)
    }
    const timeZone = ptsTimeZone(params) ?? findDeep(params, 'timeZone')
    out.robot = {
      robotCode: pick('robot_code'),
      robotTypeName: pick('robot_type_name'),
      robotType: pick('robot_type'),
      robotTypeCode: pick('robot_type_code'),
      agvModel: findDeep(params, 'adapted_agv_model') as string | undefined,
      timeZone: typeof timeZone === 'string' && timeZone.trim() ? timeZone.trim() : undefined
    }
  } catch {
    // no / unreadable params - type comes from path rules or manual override
  }
  try {
    const csv = await fsp.readFile(join(root, 'versions-v9.csv'), 'utf8')
    for (const line of csv.split(/\r?\n/).slice(1)) {
      const [name, version] = line.split(',')
      if (name && version) out.versions[name.trim()] = version.trim()
    }
  } catch {
    // optional
  }
  // module folders: directly in root or one level down (<ip>_<ts>/nav_client/...)
  const subdirs = (await fsp.readdir(root, { withFileTypes: true }).catch(() => []))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
  let moduleDir = root
  const direct = subdirs.filter((n) => MODULE_DIRS.has(n))
  if (direct.length) out.modules = direct
  else {
    for (const name of subdirs) {
      const sub = await fsp.readdir(join(root, name), { withFileTypes: true }).catch(() => [])
      const mods = sub.filter((s) => s.isDirectory()).map((s) => s.name)
      if (mods.filter((m) => MODULE_DIRS.has(m)).length >= 2) {
        out.modules = mods
        moduleDir = join(root, name)
        break
      }
    }
  }
  if (!out.ip) Object.assign(out, await ipInside(root, subdirs, moduleDir))
  // The robot names the inner logs folder when it collects them, so its time is the robot's clock.
  // The outer folder's time (VOS downloads) is the time asked for, on the downloading computer's clock.
  if (moduleDir !== root) {
    const inner = parseCollected(basename(moduleDir))
    if (inner.collectedAt) {
      if (out.collectedAt && out.collectedAt !== inner.collectedAt)
        out.requestedAt = out.collectedAt
      out.collectedAt = inner.collectedAt
    }
  }
  out.utcOffsetMin = await robotUtcOffset(moduleDir)
  return out
}

// "2026-11-28 06:00:00 -07:00: ..." (nav_client pm2 agent: robot-local time and its offset)
const PM2_OFFSET_RE = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)? ([+-])(\d\d):(\d\d):/m
// "26-11-17 12:48:46.954(-6h) ..." (qdevice logs: UTC time and the robot's offset)
const QDEV_OFFSET_RE = /^\d\d-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?\(([+-]?\d+(?:\.\d+)?)h\)/m
const QDEV_MODULES = ['error_mapper', 'log_extractor', 'msg_broker', 'audio_proxy']

/**
 * The robot clock's UTC offset in minutes, from the first lines of logs that print it: nav_client's
 * pm2 agent logs, else the qdevice logs. Undefined when neither is in the dump.
 */
async function robotUtcOffset(moduleDir: string): Promise<number | undefined> {
  for (const log of (await pm2AgentLogs(join(moduleDir, 'nav_client'))).slice(0, 3)) {
    const m = PM2_OFFSET_RE.exec(await readHead(log, 4096))
    if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
  }
  for (const mod of QDEV_MODULES) {
    const m = QDEV_OFFSET_RE.exec(await readHead(join(moduleDir, mod, 'default.log'), 4096))
    if (m) return Math.round(Number(m[1]) * 60)
  }
  return undefined
}

const IPV4 = String.raw`\d{1,3}(?:\.\d{1,3}){3}`

/**
 * The robot's IP from inside a dump whose folder name has none: a folder in it named
 * <ip>_<yymmddhhmmss> (the module logs), the address of the interface the default route goes out
 * of (robot basic info), or the robotNo in nav_client's pm2 agent logs (program logs).
 */
async function ipInside(
  root: string,
  subdirs: string[],
  moduleDir: string
): Promise<Pick<Dump, 'ip' | 'ipSource'>> {
  for (const name of subdirs) {
    const { ip } = parseCollected(name)
    if (ip) return { ip, ipSource: 'logsFolder' }
  }
  const routed = await routedIp(root)
  if (routed) return { ip: routed, ipSource: 'ifconfig' }
  const robotNo = await pm2RobotNo(join(moduleDir, 'nav_client'))
  return robotNo ? { ip: robotNo, ipSource: 'pm2' } : {}
}

/** From wifi.log (`route -n` output) and ifconfig.log: the address of the default route's interface. */
async function routedIp(root: string): Promise<string | undefined> {
  const [routes, ifconfig] = await Promise.all(
    ['wifi.log', 'ifconfig.log'].map((f) => fsp.readFile(join(root, f), 'utf8').catch(() => ''))
  )
  // Destination Gateway Genmask Flags Metric Ref Use Iface, e.g. "0.0.0.0 10.0.0.1 0.0.0.0 UG 0 0 0 ethUSB0"
  const iface = routes
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .find((c) => c.length === 8 && c[0] === '0.0.0.0' && c[3].includes('G'))?.[7]
  if (!iface) return undefined
  // one block per interface, from an unindented line: "ethUSB0: flags=…" ("ethUSB0   Link encap:…" in older ifconfig)
  for (const block of ifconfig.split(/\r?\n(?=\S)/)) {
    if (/^(\S+?):?\s/.exec(block)?.[1] !== iface) continue
    return new RegExp(String.raw`\binet (?:addr:)?(${IPV4})`).exec(block)?.[1]
  }
  return undefined
}

/**
 * The robotNo (the robot's IP) that nav_client's pm2 agent logs with each log upload strategy,
 * newest log first. Only the first MB of up to three logs is read: it appears within the first
 * few hundred KB, every few minutes.
 */
async function pm2RobotNo(navClient: string): Promise<string | undefined> {
  const robotNo = new RegExp(String.raw`"robotNo":"(${IPV4})"`)
  for (const log of (await pm2AgentLogs(navClient)).slice(0, 3)) {
    const ip = robotNo.exec(await readHead(log, 1 << 20))?.[1]
    if (ip) return ip
  }
  return undefined
}

/** nav_client's pm2 agent logs, newest first. */
async function pm2AgentLogs(navClient: string): Promise<string[]> {
  const previous = join(navClient, 'pm2_agent_previous')
  return [
    join(navClient, 'pm2_agent_latest', 'pm2_agent.log'),
    ...(await fsp.readdir(previous).catch(() => []))
      .filter((n) => n.endsWith('.log'))
      .sort()
      .reverse()
      .map((n) => join(previous, n))
  ]
}

/** The first `bytes` of a file as text; '' when it can't be read. */
async function readHead(file: string, bytes: number): Promise<string> {
  const fh = await fsp.open(file, 'r').catch(() => null)
  if (!fh) return ''
  try {
    const buf = Buffer.alloc(bytes)
    const { bytesRead } = await fh.read(buf, 0, bytes, 0)
    return buf.toString('utf8', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await fh.close()
  }
}

/** The photos and videos in a dump's media folder (0 without one). */
async function countMedia(dumpPath: string): Promise<number> {
  const entries = await fsp
    .readdir(join(dumpPath, DUMP_MEDIA_DIR), { withFileTypes: true })
    .catch(() => [])
  return entries.filter((e) => e.isFile() && !e.name.startsWith('.') && mediaKind(e.name)).length
}

/** Counts a dump's photos and videos again, after some were added or removed. */
export async function recountMedia(id: string): Promise<void> {
  const l = await load()
  const d = l.dumps[id]
  if (!d) return
  const n = await countMedia(d.path)
  if (n === d.mediaCount) return
  d.mediaCount = n
  await save()
  broadcast('library:changed')
}

function dumpId(p: string): string {
  return createHash('sha1').update(p.toLowerCase()).digest('hex').slice(0, 12)
}

/** Base name of an archive without its extension(s). */
function archiveBase(p: string): string {
  return basename(p).replace(ARCHIVE_RE, '')
}

/**
 * Scans the library. Resolves once a scan that started after this call has finished, so the files
 * on disk now are in the library (a call during a scan waits for one more, shared by such calls).
 */
export function rescan(): Promise<void> {
  if (!scan) {
    scan = scanOnce().finally(() => {
      scan = null
    })
    return scan
  }
  nextScan ??= scan
    .catch(() => undefined)
    .then(() => {
      nextScan = null
      return scan ?? rescan()
    })
  return nextScan
}

async function scanOnce(): Promise<void> {
  scanning = true
  broadcast('library:changed')
  try {
    await doRescan()
  } finally {
    scanning = false
    broadcast('library:changed')
  }
}

async function doRescan(): Promise<void> {
  const l = await load()
  const settings = await getSettings()
  const types = await getRobotTypes()
  const validLocs = new Set(settings.locations.map((x) => x.id))
  const fallbackLoc = settings.locations[0].id

  for (const loc of settings.locations) {
    await fsp.mkdir(loc.libraryDir, { recursive: true }).catch(() => undefined)
  }

  // Deepest library folders first, so a folder inside another location's library claims its dumps first.
  const librarySources = [...settings.locations]
    .sort((a, b) => b.libraryDir.length - a.libraryDir.length)
    .map((loc) => ({ root: loc.libraryDir, source: 'library' as const, locationId: loc.id }))
  const linkedSources = l.linked.map((root) => {
    const locId = l.linkedLocations[root.toLowerCase()]
    return {
      root,
      source: 'linked' as const,
      locationId: locId && validLocs.has(locId) ? locId : fallbackLoc
    }
  })
  const sources: { root: string; source: Dump['source']; locationId: string }[] = [
    ...librarySources,
    ...linkedSources
  ]

  const seen = new Set<string>()
  const added: string[] = []
  const hidden = new Set(l.hidden)

  for (const { root, source, locationId } of sources) {
    if (!(await exists(root))) continue
    for (const dr of await scanTree(root)) {
      const id = dumpId(dr)
      if (seen.has(id) || hidden.has(dr.toLowerCase())) continue
      seen.add(id)
      const prev = l.dumps[id]
      let info: DumpInfo | null = null
      if (prev) {
        const st = await fsp.stat(join(dr, 'params-v9.json')).catch(() => null)
        // also while it has no IP (or no IP source): older versions looked in the folder name only;
        // and when an older reader filled it (no robot clock time or offset yet)
        if (
          !st ||
          st.mtimeMs !== prev.infoMtime ||
          !prev.ipSource ||
          prev.infoVersion !== DUMP_INFO_VERSION
        ) {
          info = await readDumpInfo(dr)
        }
      } else {
        info = await readDumpInfo(dr)
        added.push(id)
      }
      const archivePath = Object.entries(l.extracted).find(([, dest]) => isInside(dest, dr))?.[0]
      const keptLoc =
        prev?.locationId && validLocs.has(prev.locationId) ? prev.locationId : locationId
      const d: Dump = {
        ...(prev ?? {
          id,
          name: basename(dr),
          path: dr,
          addedAt: nowIso(),
          notes: '',
          overrideTypeId: null,
          robot: {},
          versions: {},
          modules: [],
          infoMtime: 0,
          detectedTypeId: null,
          locationId: keptLoc
        }),
        ...(info ?? {}),
        locationId: keptLoc,
        source,
        sourceRoot: root,
        archivePath: archivePath ?? prev?.archivePath,
        mediaCount: await countMedia(dr)
      }
      d.detectedTypeId = detectType(d, types)
      l.dumps[id] = d
    }
  }

  // forget dumps that are gone, hidden, or no longer under any scanned folder
  // (a temporarily unreachable folder keeps its dumps, so overrides/notes survive)
  const roots = sources.map((s) => s.root)
  for (const [id, d] of Object.entries(l.dumps)) {
    if (seen.has(id)) continue
    const underRoot = roots.some((r) => isInside(r, d.path))
    if (!underRoot || hidden.has(d.path.toLowerCase()) || (await exists(d.sourceRoot ?? d.path))) {
      delete l.dumps[id]
    }
  }
  await save()
  if (added.length) for (const fn of newDumpListeners) fn(added)
}

/** Re-run robot type detection (after robot types change). */
export async function redetect(): Promise<void> {
  const l = await load()
  const types = await getRobotTypes()
  for (const d of Object.values(l.dumps)) d.detectedTypeId = detectType(d, types)
  await save()
  broadcast('library:changed')
}

// ---------------------------------------------------------------- import

/** Where the archives being extracted now go (by lower-case path): adding one again adds nothing. */
const extracting = new Map<string, string>()

/** The folder under `root` that `archive` was extracted into, or is being; null without one. */
async function extractedIn(root: string, archive: string): Promise<string | null> {
  const key = archive.toLowerCase()
  const dest = extracting.get(key) ?? (await load()).extracted[key]
  return dest && isInside(root, dest) && (await exists(dest)) ? dest : null
}

/** Makes the folder under `root` that `archive` is to be extracted into, with extractAsJob. */
async function folderFor(root: string, archive: string): Promise<string> {
  const dest = await uniqueDest(root, archiveBase(archive))
  extracting.set(archive.toLowerCase(), dest)
  // now, so that the next archive gets another; one that can't be made is the job's error to report
  await fsp.mkdir(dest, { recursive: true }).catch(() => undefined)
  return dest
}

/**
 * Extracts `archive` into `dest` as a job, then (Settings → back up imported archives) moves it to
 * the backup folder. Resolves with the job and the archive's path now. The library knows it only
 * once it is extracted, so one that failed can be added again; what did come out of it stays.
 */
async function extractAsJob(archive: string, dest: string): Promise<{ job: Job; archive: string }> {
  const key = archive.toLowerCase()
  let now = archive
  const label = t('Extracting {name}', { name: basename(archive) })
  const job = await runJob('extract', label, async (job) => {
    try {
      await extractArchive(archive, dest)
      const l = await load()
      l.extracted[key] = dest
      await save()
    } catch (e) {
      await fsp.rmdir(dest).catch(() => undefined) // only when nothing came out of it
      throw e
    } finally {
      extracting.delete(key)
    }
    await rescan()
    now = await backUpArchive(archive, dest, job)
  })
  return { job, archive: now }
}

async function uniqueDest(parent: string, name: string): Promise<string> {
  let dest = join(parent, name)
  for (let i = 2; await exists(dest); i++) dest = join(parent, `${name}-${i}`)
  return dest
}

/** The folder Settings → back up imported archives moves archives to. */
function archiveBackupDir(settings: Settings): string {
  return settings.archiveBackupDir.trim() || paths.archiveBackups
}

/** Archives are moved one at a time, so two of one name never take the same name in the backup folder. */
let backupQueue: Promise<unknown> = Promise.resolve()
/**
 * Archives moved to the backup folder since the app started: path before (lower-case) -> after. The
 * download buttons that hold a path before (they don't outlive the app either) show it there.
 */
const movedArchives = new Map<string, string>()

/** Where a file is now: an archive moved to the backup folder is there, anything else is at `p`. */
export async function whereNow(p: string): Promise<string> {
  if (await exists(p)) return p
  const to = movedArchives.get(p.toLowerCase())
  return to && (await exists(to)) ? to : p
}

/**
 * With Settings → back up imported archives on, moves an archive just extracted into `dest` to the
 * backup folder (as name-2.7z, … when its name is taken there), and the library knows it by its new
 * path. Resolves with the archive's path now: one that can't be moved stays, and the job says why.
 */
function backUpArchive(archive: string, dest: string, job: Job): Promise<string> {
  const run = backupQueue.then(async () => {
    const settings = await getSettings()
    if (!settings.backupArchives) return archive
    const dir = archiveBackupDir(settings)
    if (isInside(dir, archive)) return archive // added again from the backup folder
    setJobStep(job, t('Moving the archive to the backup folder…'))
    try {
      await fsp.mkdir(dir, { recursive: true })
      const name = basename(archive)
      const base = archiveBase(name)
      let to = join(dir, name)
      for (let i = 2; await exists(to); i++)
        to = join(dir, `${base}-${i}${name.slice(base.length)}`)
      await moveFile(archive, to)
      const from = archive.toLowerCase()
      const key = to.toLowerCase()
      const l = await load()
      delete l.extracted[from]
      l.extracted[key] = dest
      for (const d of Object.values(l.dumps)) if (d.archivePath === from) d.archivePath = key
      await save()
      movedArchives.set(from, to)
      broadcast('library:changed')
      job.outputPath = to
      return to
    } catch (e) {
      job.error = t('Not moved to the backup folder: {error}', { error: errMsg(e) })
      return archive
    }
  })
  backupQueue = run.catch(() => undefined)
  return run
}

export async function importPaths(items: string[], locationId?: string): Promise<void> {
  const settings = await getSettings()
  const target = resolveLocation(settings, locationId)
  const l = await load()
  await fsp.mkdir(target.libraryDir, { recursive: true })
  for (const p of items) {
    const st = await fsp.stat(p).catch(() => null)
    if (!st) continue
    if (st.isFile() && ARCHIVE_RE.test(p)) {
      if (await extractedIn(target.libraryDir, p)) continue
      void extractAsJob(p, await folderFor(target.libraryDir, p))
    } else if (st.isDirectory()) {
      unhidePathsUnder(l, p)
      if (isInside(target.libraryDir, p)) {
        await rescan() // already covered by this location's library folder
      } else if (settings.copyOnImport) {
        const dest = await uniqueDest(target.libraryDir, basename(p))
        const label = t('Copying {name} into {location}', {
          name: basename(p),
          location: target.name
        })
        void runJob('copy', label, async () => {
          await fsp.cp(p, dest, { recursive: true })
          await rescan()
        })
      } else {
        if (!l.linked.some((x) => x.toLowerCase() === p.toLowerCase())) l.linked.push(p)
        l.linkedLocations[p.toLowerCase()] = target.id
        await save()
        await rescan()
      }
    }
  }
}

/**
 * Extracts an archive into the location's library (unless already there) and resolves with the
 * dumps in it, once they are in the library, and the archive's path now (it moves when Settings →
 * back up imported archives is on).
 */
export async function importArchive(
  archive: string,
  locationId?: string
): Promise<{ dumps: Dump[]; archive: string }> {
  if (!ARCHIVE_RE.test(archive)) throw new Error(`Not an archive the library extracts: ${archive}`)
  const settings = await getSettings()
  const target = resolveLocation(settings, locationId)
  let now = archive
  const before = await extractedIn(target.libraryDir, archive)
  const dest = before ?? (await folderFor(target.libraryDir, archive))
  if (!before) {
    const r = await extractAsJob(archive, dest)
    if (r.job.status === 'error')
      throw new Error(
        t('Could not extract {name}: {error}', {
          name: basename(archive),
          error: r.job.error ?? ''
        })
      )
    now = r.archive
  }
  const inside = Object.values((await load()).dumps).filter((d) => isInside(dest, d.path))
  // outermost first: a dump folder nested in another one is rarely the one meant
  return { dumps: inside.sort((a, b) => a.path.length - b.path.length), archive: now }
}

function unhidePathsUnder(l: StoredLibrary, p: string): void {
  l.hidden = l.hidden.filter((h) => !isInside(p, h) && !isInside(h, p))
}

// ---------------------------------------------------------------- edit / remove

export async function setDumpType(id: string, typeId: string | null): Promise<void> {
  const l = await load()
  if (!l.dumps[id]) return
  l.dumps[id].overrideTypeId = typeId
  await save()
  broadcast('library:changed')
}

export async function setDumpLocation(id: string, locationId: string): Promise<boolean> {
  const settings = await getSettings()
  if (!settings.locations.some((x) => x.id === locationId)) return false
  const l = await load()
  if (!l.dumps[id] || l.dumps[id].locationId === locationId) return false
  l.dumps[id].locationId = locationId
  await save()
  broadcast('library:changed')
  return true
}

export async function setDumpNotes(id: string, notes: string): Promise<void> {
  const l = await load()
  if (!l.dumps[id]) return
  l.dumps[id].notes = notes
  await save()
  broadcast('library:changed')
}

export async function removeDump(id: string, deleteFiles: boolean): Promise<void> {
  const l = await load()
  const settings = await getSettings()
  const d = l.dumps[id]
  if (!d) return
  const libDirs = settings.locations.map((x) => x.libraryDir)
  const libRoot =
    d.source === 'library'
      ? (libDirs.find(
          (r) => r.toLowerCase() === d.sourceRoot.toLowerCase() && isInside(r, d.path)
        ) ?? libDirs.find((r) => isInside(r, d.path)))
      : undefined
  if (deleteFiles && libRoot) {
    // delete the top-level library folder that holds this dump
    const top = relative(libRoot, d.path).split(sep)[0]
    if (top) await fsp.rm(join(libRoot, top), { recursive: true, force: true })
  } else {
    l.hidden.push(d.path.toLowerCase())
  }
  delete l.dumps[id]
  await save()
  broadcast('library:changed')
}

/** Reassigns linked roots and dumps from a deleted location, then rescans remaining roots. */
export async function reassignLocation(fromId: string, toId: string): Promise<void> {
  const l = await load()
  for (const [k, v] of Object.entries(l.linkedLocations)) {
    if (v === fromId) l.linkedLocations[k] = toId
  }
  for (const d of Object.values(l.dumps)) {
    if (d.locationId === fromId) d.locationId = toId
  }
  await save()
  await rescan()
}

export async function unhideAll(): Promise<void> {
  const l = await load()
  l.hidden = []
  await save()
  await rescan()
}
