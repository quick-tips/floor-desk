import { spawn } from "child_process";
import { createHash } from "crypto";
import { FSWatcher, promises as fsp, watch } from "fs";
import { basename, dirname, join, relative, sep } from "path";
import type { Dump, Job, LibraryState } from "../shared/types";
import { detectType, getRobotTypes } from "./robotTypes";
import { getSettings } from "./settings";
import { broadcast, debounce, exists, isInside, nowIso, paths, readJson, shortId, writeJson } from "./util";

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
const DUMP_NAME_RE = /^(\d{1,3}(?:\.\d{1,3}){3})_(\d{12})$/
const MAX_DEPTH = 6

interface StoredLibrary {
  dumps: Record<string, Dump>
  /** archive path (lower-case) -> folder it was extracted to */
  extracted: Record<string, string>
  /** Folders indexed in place (imported without copying). */
  linked: string[]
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
const watchers: FSWatcher[] = []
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
      hidden: []
    })
    lib.linked ??= []
    lib.hidden ??= []
    lib.extracted ??= {}
    // Drop the retired `group` field from dumps saved by older versions.
    for (const d of Object.values(lib.dumps)) delete (d as Dump & { group?: string }).group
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

/** Runs `work` as a job in the jobs list; resolves with the job (status 'done' or 'error'). */
export async function runJob(
  kind: Job['kind'],
  label: string,
  work: () => Promise<void>
): Promise<Job> {
  const job: Job = { id: shortId(), kind, label, status: 'running', startedAt: nowIso() }
  jobs.unshift(job)
  if (jobs.length > 50) jobs.length = 50
  broadcast('jobs:changed', jobs)
  try {
    await work()
    job.status = 'done'
  } catch (e) {
    job.status = 'error'
    job.error = e instanceof Error ? e.message : String(e)
  }
  job.finishedAt = nowIso()
  broadcast('jobs:changed', jobs)
  return job
}

// ---------------------------------------------------------------- scanning

interface ScanResult {
  dumpRoots: string[]
  archives: string[]
}

async function scanTree(root: string): Promise<ScanResult> {
  const res: ScanResult = { dumpRoots: [], archives: [] }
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
      res.dumpRoots.push(dir)
      return
    }
    for (const e of entries) {
      if (e.isFile() && ARCHIVE_RE.test(e.name)) res.archives.push(join(dir, e.name))
    }
    if (depth >= MAX_DEPTH) return
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue
      await walk(join(dir, e.name), depth + 1)
    }
  }
  await walk(root, 0)
  return res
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

async function readDumpInfo(
  root: string
): Promise<Pick<Dump, 'robot' | 'versions' | 'modules' | 'ip' | 'collectedAt' | 'infoMtime'>> {
  const out: Pick<Dump, 'robot' | 'versions' | 'modules' | 'ip' | 'collectedAt' | 'infoMtime'> = {
    robot: {},
    versions: {},
    modules: [],
    infoMtime: 0
  }
  // ip + collection time from this folder or the nearest ancestor named <ip>_<yymmddhhmmss>
  let probe = root
  for (let i = 0; i < 3; i++) {
    const p = parseCollected(basename(probe))
    if (p.ip) {
      Object.assign(out, p)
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
    out.robot = {
      robotCode: pick('robot_code'),
      robotTypeName: pick('robot_type_name'),
      robotType: pick('robot_type'),
      robotTypeCode: pick('robot_type_code'),
      agvModel: findDeep(params, 'adapted_agv_model') as string | undefined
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
  try {
    const entries = await fsp.readdir(root, { withFileTypes: true })
    const direct = entries
      .filter((e) => e.isDirectory() && MODULE_DIRS.has(e.name))
      .map((e) => e.name)
    if (direct.length) out.modules = direct
    else {
      for (const e of entries) {
        if (!e.isDirectory()) continue
        const sub = await fsp.readdir(join(root, e.name), { withFileTypes: true }).catch(() => [])
        const mods = sub.filter((s) => s.isDirectory()).map((s) => s.name)
        if (mods.filter((m) => MODULE_DIRS.has(m)).length >= 2) {
          out.modules = mods
          break
        }
      }
    }
  } catch {
    // ignore
  }
  return out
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
  await fsp.mkdir(settings.libraryDir, { recursive: true })

  const sources: { root: string; source: Dump['source'] }[] = [
    ...settings.watchFolders.map((root) => ({ root, source: 'watched' as const })),
    { root: settings.libraryDir, source: 'library' as const },
    ...l.linked.map((root) => ({ root, source: 'linked' as const }))
  ]

  const seen = new Set<string>()
  const added: string[] = []
  const toExtract: { archive: string; dest: string }[] = []
  const hidden = new Set(l.hidden)

  for (const { root, source } of sources) {
    if (!(await exists(root))) continue
    const { dumpRoots, archives } = await scanTree(root)
    for (const dr of dumpRoots) {
      const id = dumpId(dr)
      if (seen.has(id) || hidden.has(dr.toLowerCase())) continue
      seen.add(id)
      const prev = l.dumps[id]
      let info: Awaited<ReturnType<typeof readDumpInfo>> | null = null
      if (prev) {
        const st = await fsp.stat(join(dr, 'params-v9.json')).catch(() => null)
        if (!st || st.mtimeMs !== prev.infoMtime) info = await readDumpInfo(dr)
      } else {
        info = await readDumpInfo(dr)
        added.push(id)
      }
      const archivePath = Object.entries(l.extracted).find(([, dest]) => isInside(dest, dr))?.[0]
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
          detectedTypeId: null
        }),
        ...(info ?? {}),
        source,
        sourceRoot: root,
        archivePath: archivePath ?? prev?.archivePath
      }
      d.detectedTypeId = detectType(d, types)
      l.dumps[id] = d
    }
    if (source === 'watched' && settings.autoExtractWatched) {
      for (const a of archives) {
        const base = archiveBase(a)
        if (l.extracted[a.toLowerCase()]) continue
        if (await exists(join(dirname(a), base))) continue // already extracted next to it
        toExtract.push({ archive: a, dest: join(settings.libraryDir, base) })
      }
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

  for (const { archive, dest } of toExtract) {
    l.extracted[archive.toLowerCase()] = dest // mark first so watcher-triggered rescans don't queue it twice
    await save()
    void extractArchive(archive, dest)
  }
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

function tarBinary(): string {
  // Windows' bundled bsdtar reads .tar.gz, .zip and .7z; Git's GNU tar (often first on PATH) does not read .7z.
  if (process.platform === 'win32')
    return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
  return 'tar'
}

function extractArchive(archive: string, dest: string): Promise<Job> {
  return runJob('extract', `Extracting ${basename(archive)}`, async () => {
    await fsp.mkdir(dest, { recursive: true })
    await new Promise<void>((resolve, reject) => {
      const p = spawn(tarBinary(), ['-xf', archive, '-C', dest], { windowsHide: true })
      let err = ''
      p.stderr.on('data', (b) => (err = (err + b.toString()).slice(-4000)))
      p.on('error', reject)
      p.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(err.trim() || `tar exited with ${code}`))
      )
    })
    const l = await load()
    l.extracted[archive.toLowerCase()] = dest
    await save()
    await rescan()
  })
}

async function uniqueDest(parent: string, name: string): Promise<string> {
  let dest = join(parent, name)
  for (let i = 2; await exists(dest); i++) dest = join(parent, `${name}-${i}`)
  return dest
}

export async function importPaths(items: string[]): Promise<void> {
  const settings = await getSettings()
  const l = await load()
  await fsp.mkdir(settings.libraryDir, { recursive: true })
  for (const p of items) {
    const st = await fsp.stat(p).catch(() => null)
    if (!st) continue
    if (st.isFile() && ARCHIVE_RE.test(p)) {
      const already = l.extracted[p.toLowerCase()]
      if (already && (await exists(already))) continue
      const dest = await uniqueDest(settings.libraryDir, archiveBase(p))
      l.extracted[p.toLowerCase()] = dest
      await save()
      void extractArchive(p, dest)
    } else if (st.isDirectory()) {
      unhidePathsUnder(l, p)
      if (isInside(settings.libraryDir, p) || settings.watchFolders.some((w) => isInside(w, p))) {
        await rescan() // already covered by a scanned root
      } else if (settings.copyOnImport) {
        const dest = await uniqueDest(settings.libraryDir, basename(p))
        void runJob('copy', `Copying ${basename(p)} into the library`, async () => {
          await fsp.cp(p, dest, { recursive: true })
          await rescan()
        })
      } else {
        if (!l.linked.some((x) => x.toLowerCase() === p.toLowerCase())) l.linked.push(p)
        await save()
        await rescan()
      }
    }
  }
}

/**
 * Extracts an archive into the library (unless it was already) and resolves with the dumps in it,
 * once they are in the library.
 */
export async function importArchive(archive: string): Promise<Dump[]> {
  if (!ARCHIVE_RE.test(archive)) throw new Error(`Not an archive the library extracts: ${archive}`)
  const settings = await getSettings()
  const l = await load()
  let dest = l.extracted[archive.toLowerCase()]
  if (!dest || !(await exists(dest))) {
    await fsp.mkdir(settings.libraryDir, { recursive: true })
    dest = await uniqueDest(settings.libraryDir, archiveBase(archive))
    l.extracted[archive.toLowerCase()] = dest
    await save()
    const job = await extractArchive(archive, dest)
    if (job.status === 'error')
      throw new Error(`Could not extract ${basename(archive)}: ${job.error}`)
  }
  const inside = Object.values((await load()).dumps).filter((d) => isInside(dest, d.path))
  // outermost first: a dump folder nested in another one is rarely the one meant
  return inside.sort((a, b) => a.path.length - b.path.length)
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
  if (deleteFiles && isInside(settings.libraryDir, d.path)) {
    // delete the top-level library folder that holds this dump
    const top = relative(settings.libraryDir, d.path).split(sep)[0]
    if (top) await fsp.rm(join(settings.libraryDir, top), { recursive: true, force: true })
  } else {
    l.hidden.push(d.path.toLowerCase())
  }
  delete l.dumps[id]
  await save()
  broadcast('library:changed')
}

export async function unhideAll(): Promise<void> {
  const l = await load()
  l.hidden = []
  await save()
  await rescan()
}

// ---------------------------------------------------------------- watching

export async function restartWatchers(): Promise<void> {
  while (watchers.length) watchers.pop()?.close()
  const settings = await getSettings()
  const trigger = debounce(() => void rescan(), 4000)
  for (const folder of settings.watchFolders) {
    if (!(await exists(folder))) continue
    try {
      const w = watch(folder, { recursive: true }, (_evt, name) => {
        // only react to changes near the top of the tree (new dumps/archives), not log churn deep inside
        if (!name || String(name).split(/[\\/]/).length <= 4) trigger()
      })
      w.on('error', () => undefined)
      watchers.push(w)
    } catch {
      // folder not watchable - manual rescan still works
    }
  }
}
