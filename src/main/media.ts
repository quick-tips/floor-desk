// Photos and videos attached to log dumps (src/shared/media.ts): listing them, adding them from this
// computer, uploads from FloorPilot in pieces (the phone link), also for logs still downloading
// (staged until their dump is in the library, or their folder in Downloads), thumbnails, and the
// rla-media: protocol the window shows them through.
//
// They are files in the dump's _media folder, so they stay with the dump: Export 7z takes them
// along, deleting the dump from the library deletes them, and the agent can open the photos.

import { app, nativeImage, type NativeImage, protocol, shell } from 'electron'
import { randomBytes } from 'crypto'
import { constants as fsConstants, createReadStream, promises as fsp } from 'fs'
import { basename, extname, join } from 'path'
import { Readable } from 'stream'
import { DUMP_MEDIA_DIR, type DumpMedia, MEDIA_SCHEME, mediaKind } from '../shared/media'
import type { PhoneMedia } from '../shared/phone'
import type { Dump } from '../shared/types'
import { utcOffsetLabel } from '../shared/vos'
import { getDump, recountMedia } from './library'
import { broadcast, exists, isInside, moveFile } from './util'
import { t, tl } from '../shared/i18n'

const dirOf = (dump: Dump): string => join(dump.path, DUMP_MEDIA_DIR)

const trashName = process.platform === 'darwin' ? tl('the Trash') : tl('the Recycle Bin')

async function dumpOf(id: string): Promise<Dump> {
  const d = await getDump(id)
  if (!d) throw new Error(t('This log dump is no longer in the library'))
  return d
}

/**
 * A file name as it is kept: no folders, nothing Windows refuses in a name, no leading dot (those
 * are hidden, and uploads in progress), a lower-case extension.
 */
function cleanName(raw: string): string {
  const name = basename(raw.replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '')
  const ext = extname(name)
  let base = name.slice(0, name.length - ext.length).slice(0, 100) || 'media'
  if (base.startsWith('.')) base = `_${base.slice(1)}`
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = `_${base}`
  return base + ext.toLowerCase()
}

/** The full path of one of a dump's photos or videos; throws when there is no such file. */
async function mediaFile(dumpId: string, name: string): Promise<string> {
  return fileIn(dirOf(await dumpOf(dumpId)), name)
}

/** The full path of a photo or video in `dir`; throws when there is no such file. */
async function fileIn(dir: string, name: string): Promise<string> {
  const file = join(dir, name)
  if (
    !name ||
    name !== basename(name) ||
    /[\\/]/.test(name) ||
    name.startsWith('.') ||
    !mediaKind(name) ||
    !isInside(dir, file) ||
    !(await exists(file))
  ) {
    throw new Error(t('No photo or video named {name} in this dump', { name }))
  }
  return file
}

async function listIn(dir: string): Promise<DumpMedia[]> {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  const out: DumpMedia[] = []
  for (const e of entries) {
    const kind = e.isFile() && !e.name.startsWith('.') ? mediaKind(e.name) : null
    if (!kind) continue
    const path = join(dir, e.name)
    const st = await fsp.stat(path).catch(() => null)
    if (st) out.push({ name: e.name, kind, size: st.size, takenAt: st.mtime.toISOString(), path })
  }
  return out.sort((a, b) => a.takenAt.localeCompare(b.takenAt) || a.name.localeCompare(b.name))
}

/** A dump's photos and videos, oldest first. */
export async function listMedia(dumpId: string): Promise<DumpMedia[]> {
  return listIn(dirOf(await dumpOf(dumpId)))
}

/** What the phone is told of a photo or video: where it is on this computer stays here. */
export const phoneMedia = ({ name, kind, size, takenAt }: DumpMedia): PhoneMedia => ({
  name,
  kind,
  size,
  takenAt
})

let placing: Promise<unknown> = Promise.resolve()

/** Runs `fn` after the files being put somewhere before it, so two never take the same name. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = placing.then(fn)
  placing = run.catch(() => undefined)
  return run
}

/** `name`, or name-2, name-3… when that is taken in `dir` (made if missing). Run inside `serial`. */
async function freeName(dir: string, name: string): Promise<string> {
  await fsp.mkdir(dir, { recursive: true })
  const ext = extname(name)
  const base = name.slice(0, name.length - ext.length)
  let free = name
  for (let i = 2; await exists(join(dir, free)); i++) free = `${base}-${i}${ext}`
  return free
}

/**
 * Puts a file into `dir` as `name`, or name-2, name-3… when that is taken. One at a time, so two
 * files never take the same name. Resolves with the name it got.
 */
function place(dir: string, name: string, put: (to: string) => Promise<void>): Promise<string> {
  return serial(async () => {
    const free = await freeName(dir, name)
    await put(join(dir, free))
    return free
  })
}

async function changed(dumpId: string): Promise<void> {
  await recountMedia(dumpId)
  broadcast('media:changed', dumpId)
}

/**
 * Copies photos and videos into a dump, keeping their modified time (when they were taken). Other
 * files, and files already in the dump's media folder, are skipped.
 */
export async function addMediaFiles(
  dumpId: string,
  files: string[]
): Promise<{ added: number; skipped: string[] }> {
  const dir = dirOf(await dumpOf(dumpId))
  const skipped: string[] = []
  let added = 0
  for (const f of files) {
    const st = await fsp.stat(f).catch(() => null)
    if (!st?.isFile() || !mediaKind(f) || isInside(dir, f)) {
      skipped.push(basename(f))
      continue
    }
    try {
      await place(dir, cleanName(f), async (to) => {
        await fsp.copyFile(f, to, fsConstants.COPYFILE_EXCL)
        await fsp.utimes(to, st.atime, st.mtime)
      })
      added++
    } catch (e) {
      if (added) await changed(dumpId)
      const error = (e as Error).message
      throw new Error(
        t('Could not copy {name} into {dir}: {error}', { name: basename(f), dir, error }),
        {
          cause: e
        }
      )
    }
  }
  if (added) await changed(dumpId)
  return { added, skipped }
}

/** Moves one of a dump's photos or videos to the Recycle Bin (the Trash on macOS). */
export async function removeMedia(dumpId: string, name: string): Promise<void> {
  const file = await mediaFile(dumpId, name)
  try {
    await shell.trashItem(file)
  } catch (e) {
    const error = (e as Error).message
    throw new Error(
      t('Could not move {name} to {trash}: {error}', { name, trash: t(trashName), error }),
      {
        cause: e
      }
    )
  }
  await changed(dumpId)
}

/** Opens the dump's media folder (made if it isn't there yet). */
export async function openMediaFolder(dumpId: string): Promise<void> {
  const dir = dirOf(await dumpOf(dumpId))
  await fsp.mkdir(dir, { recursive: true })
  const err = await shell.openPath(dir)
  if (err) throw new Error(err)
}

// ---------------------------------------------------------------- uploads from the phone

/**
 * Bytes of the file in each media.chunk. Base64 inside the sealed request, and the request base64
 * again, make about 0.93 MB a call (server.ts MAX_BODY).
 */
export const UPLOAD_CHUNK = 512 * 1024
/** An upload the phone stops sending for this long is dropped, with what came of it. */
const UPLOAD_IDLE_MS = 30 * 60e3
/** A finished upload is remembered this long, so finishing it again (a lost answer) answers the same. */
const FINISHED_MS = 10 * 60e3
const PART_PREFIX = '.upload-'

/**
 * Where an upload goes: a dump, a folder (photos for logs saved into Downloads), or the photos
 * staged under a key for logs still on their way.
 */
export type UploadTarget = StagedTarget | { staged: string }

interface Upload {
  id: string
  device: string
  to: UploadTarget
  dir: string
  /** The file it comes into: hidden in the media (or staging) folder until it is complete. */
  part: string
  name: string
  size: number
  received: number
  /** When it was taken, epoch ms on the phone's clock. */
  takenAt?: number
  touchedAt: number
}

const uploads = new Map<string, Upload>()
const finished = new Map<string, { device: string; media: DumpMedia; at: number }>()

/**
 * The phone sends one file after another, a moment apart: uploads for logs are over once none has
 * begun, sent a piece or finished for this long.
 */
const UPLOAD_QUIET_MS = 10e3
/** When uploads last moved, by where they go (see activityKey). */
const lastActivity = new Map<string, number>()

const activityKey = (to: UploadTarget): string =>
  'staged' in to ? `staged:${to.staged}` : 'dumpId' in to ? `dump:${to.dumpId}` : `dir:${to.dir}`

function touch(u: Upload): void {
  u.touchedAt = Date.now()
  lastActivity.set(activityKey(u.to), u.touchedAt)
}

/** Unfinished uploads from before the app last started: nothing will send the rest of them. */
async function dropStaleParts(dir: string): Promise<void> {
  for (const n of await fsp.readdir(dir).catch(() => [] as string[])) {
    const id = n.startsWith(PART_PREFIX) ? n.slice(PART_PREFIX.length).replace(/\.part$/, '') : ''
    if (id && !uploads.has(id)) await fsp.rm(join(dir, n), { force: true }).catch(() => undefined)
  }
}

export async function beginUpload(
  device: string,
  to: UploadTarget,
  p: { name: string; size: number; takenAt?: number }
): Promise<{ uploadId: string; chunk: number }> {
  let dir: string
  if ('staged' in to) {
    staging.add(to.staged)
    dir = stagedDir(to.staged)
  } else dir = await targetDir(to)
  const name = cleanName(p.name)
  if (!mediaKind(name)) throw new Error(t('Only photos and videos can be added to a log dump'))
  const id = randomBytes(8).toString('hex')
  const part = join(dir, `${PART_PREFIX}${id}.part`)
  try {
    await fsp.mkdir(dir, { recursive: true })
    await dropStaleParts(dir)
    await fsp.writeFile(part, '')
  } catch (e) {
    throw new Error(t("Can't add files to {dir}: {error}", { dir, error: (e as Error).message }), {
      cause: e
    })
  }
  const u: Upload = {
    id,
    device,
    to,
    dir,
    part,
    name,
    size: p.size,
    received: 0,
    takenAt: p.takenAt,
    touchedAt: Date.now()
  }
  uploads.set(id, u)
  touch(u)
  return { uploadId: id, chunk: UPLOAD_CHUNK }
}

function uploadOf(device: string, id: string): Upload {
  const u = uploads.get(id)
  if (!u || u.device !== device) {
    throw new Error('This upload is no longer on the computer: send the file again')
  }
  return u
}

/**
 * Writes a piece of an upload at `offset`. Pieces come in order; one sent again (its answer was
 * lost) is written again at the same place, which changes nothing.
 */
export async function uploadChunk(
  device: string,
  id: string,
  offset: number,
  data: string
): Promise<{ received: number }> {
  const u = uploadOf(device, id)
  const buf = Buffer.from(data, 'base64')
  if (offset > u.received) throw new Error('A piece of the upload is missing: send the file again')
  if (offset + buf.length > u.size) throw new Error('The upload is larger than the phone said')
  touch(u)
  const fh = await fsp.open(u.part, 'r+')
  try {
    await fh.write(buf, 0, buf.length, offset)
  } finally {
    await fh.close()
  }
  u.received = Math.max(u.received, offset + buf.length)
  touch(u)
  return { received: u.received }
}

/**
 * Ends a complete upload: the file joins the dump's photos and videos, dated when it was taken; one
 * for logs still on their way stays staged until they are in the library (see settleStaged).
 */
export async function finishUpload(device: string, id: string): Promise<DumpMedia> {
  const done = finished.get(id)
  if (done && done.device === device) return done.media
  const u = uploadOf(device, id)
  if (u.received !== u.size) {
    throw new Error(`Only ${u.received} of ${u.size} bytes came: send the file again`)
  }
  uploads.delete(id)
  touch(u)
  const { media, dumpId } = await serial(async () => {
    // where staged photos go is settled inside `serial`, so none is left behind in the staging folder
    const to = 'staged' in u.to ? settled.get(u.to.staged) : u.to
    const dir = to ? await targetDir(to) : u.dir
    const name = await freeName(dir, u.name)
    const path = join(dir, name)
    await moveFile(u.part, path)
    if (u.takenAt) await fsp.utimes(path, new Date(), new Date(u.takenAt))
    const st = await fsp.stat(path)
    const media: DumpMedia = {
      name,
      kind: mediaKind(name)!,
      size: st.size,
      takenAt: st.mtime.toISOString(),
      path
    }
    return { media, dumpId: to && 'dumpId' in to ? to.dumpId : undefined }
  })
  if ('staged' in u.to) await dropStagedDir(u.to.staged)
  finished.set(id, { device, media, at: Date.now() })
  if (dumpId) await changed(dumpId)
  return media
}

export async function cancelUpload(device: string, id: string): Promise<void> {
  const u = uploads.get(id)
  if (!u || u.device !== device) return
  uploads.delete(id)
  await fsp.rm(u.part, { force: true }).catch(() => undefined)
  if ('staged' in u.to) await dropStagedDir(u.to.staged)
}

/** Drops a phone's unfinished uploads (it was forgotten). */
export function dropUploads(device: string): void {
  for (const u of [...uploads.values()]) if (u.device === device) void cancelUpload(device, u.id)
}

// ---------------------------------------------------------------- photos for logs on their way

/**
 * Photos and videos a phone sends for robot logs still downloading (phone/jobs.ts), staged here by
 * the download's key until the logs are in the library, then moved into their dump's media folder
 * before the analysis starts, so the agent sees them.
 */
const stagingRoot = (): string => join(app.getPath('userData'), 'phone-media')
const stagedDir = (key: string): string => join(stagingRoot(), key)

/** Where photos staged under a key go once their logs are settled: their dump, or a folder. */
export type StagedTarget = { dumpId: string } | { dir: string }

/** Keys staged under since the app started. */
const staging = new Set<string>()
const settled = new Map<string, StagedTarget>()

async function targetDir(to: StagedTarget): Promise<string> {
  return 'dumpId' in to ? dirOf(await dumpOf(to.dumpId)) : to.dir
}

/** The staging folder, once nothing is in it or coming into it. */
async function dropStagedDir(key: string): Promise<void> {
  await fsp.rmdir(stagedDir(key)).catch(() => undefined)
}

/** The photos and videos staged under `key`, oldest first; [] once they went where they belong. */
export function listStaged(key: string): Promise<DumpMedia[]> {
  return listIn(stagedDir(key))
}

/** Some of `key`'s staged photos and videos are still being sent. */
export function stillSending(key: string): boolean {
  return [...uploads.values()].some((u) => 'staged' in u.to && u.to.staged === key)
}

/** A phone is sending photos or videos for logs staged under `key` that became `dumpId`. */
export function phoneSending(key: string, dumpId: string): boolean {
  const now = Date.now()
  return [`staged:${key}`, `dump:${dumpId}`].some(
    (k) => now - (lastActivity.get(k) ?? 0) < UPLOAD_QUIET_MS
  )
}

/**
 * Waits while a phone sends photos or videos for logs staged under `key` that became `dumpId`
 * (see phoneSending), at most `maxMs`, so they are in the dump before its analysis starts.
 */
export async function waitForPhone(key: string, dumpId: string, maxMs: number): Promise<void> {
  const until = Date.now() + maxMs
  while (Date.now() < until && phoneSending(key, dumpId)) {
    await new Promise((r) => setTimeout(r, 1000))
  }
}

/**
 * Moves the photos and videos staged under `key` to `to`: the dump their logs became, or a folder
 * when the logs didn't reach the library. Those still being sent follow when they are complete.
 * Resolves with how many moved.
 */
export async function settleStaged(key: string, to: StagedTarget): Promise<number> {
  const moved = await serial(async () => {
    settled.set(key, to)
    const items = await listStaged(key)
    if (!items.length) return 0
    const dir = await targetDir(to)
    for (const m of items) await moveFile(m.path, join(dir, await freeName(dir, m.name)))
    return items.length
  })
  await dropStagedDir(key)
  if (moved && 'dumpId' in to) await changed(to.dumpId)
  return moved
}

/** The photos and videos in a folder (one of setAsideFolder's), oldest first. */
export function listFolder(dir: string): Promise<DumpMedia[]> {
  return listIn(dir)
}

/** Thumbnails of photos and videos in a folder (one of setAsideFolder's), as thumbsForPhone. */
export function folderThumbsForPhone(
  dir: string,
  names: string[]
): Promise<Record<string, string | null>> {
  return thumbsIn(dir, names)
}

/** Thumbnails of photos and videos staged under `key`, as thumbsForPhone. */
export function stagedThumbsForPhone(
  key: string,
  names: string[]
): Promise<Record<string, string | null>> {
  return thumbsIn(stagedDir(key), names)
}

/**
 * A folder in Downloads for photos and videos whose logs are no dump there (saved into Downloads,
 * or never reached the library), named after them ("FloorPilot photos - RC123 2026-12-09 1412").
 */
export function setAsideFolder(about: string): string {
  const name = `FloorPilot photos - ${about}`
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .trim()
    .replace(/[. ]+$/, '')
  return join(app.getPath('downloads'), name)
}

/**
 * Photos and videos staged before the app last started, for downloads that ended with it: moved into
 * a folder in Downloads. Their unfinished uploads are dropped.
 */
export async function rescueStaged(): Promise<void> {
  for (const key of await fsp.readdir(stagingRoot()).catch(() => [] as string[])) {
    if (staging.has(key)) continue
    const dir = stagedDir(key)
    for (const n of await fsp.readdir(dir).catch(() => [] as string[])) {
      if (n.startsWith(PART_PREFIX))
        await fsp.rm(join(dir, n), { force: true }).catch(() => undefined)
    }
    const items = await listStaged(key)
    if (items.length) {
      const day = items[0].takenAt.slice(0, 10)
      await settleStaged(key, { dir: setAsideFolder(`${day} ${key}`) })
    } else await dropStagedDir(key)
  }
}

setInterval(() => {
  const now = Date.now()
  for (const u of [...uploads.values()]) {
    if (now - u.touchedAt > UPLOAD_IDLE_MS) void cancelUpload(u.device, u.id)
  }
  for (const [id, f] of finished) if (now - f.at > FINISHED_MS) finished.delete(id)
  for (const [k, at] of lastActivity) if (now - at > UPLOAD_QUIET_MS) lastActivity.delete(k)
}, 60e3).unref()

// ---------------------------------------------------------------- pictures

/** Thumbnails' longer side, in the window and on the phone. */
const THUMB_PX = 320
/** A photo shown on the phone: its longer side at most this. */
const VIEW_PX = 1600

/** Thumbnails made, newest used last: `<path>|<mtime>|<size>` → JPEG. */
const thumbs = new Map<string, Buffer>()
const MAX_THUMBS = 400

function fit(img: NativeImage, px: number): NativeImage {
  const { width, height } = img.getSize()
  const s = px / Math.max(width, height, 1)
  return s < 1
    ? img.resize({ width: Math.round(width * s), height: Math.round(height * s), quality: 'good' })
    : img
}

/**
 * A JPEG of a photo or video at most `px` on its longer side: the system's thumbnail (Explorer's,
 * Quick Look's: a video's frame, photos turned upright), else the photo itself scaled. Null when
 * neither can be made.
 */
async function picture(file: string, px: number): Promise<Buffer | null> {
  let img = await nativeImage
    .createThumbnailFromPath(file, { width: px, height: px })
    .catch((): NativeImage | null => null)
  if ((!img || img.isEmpty()) && mediaKind(file) === 'photo') {
    const full = nativeImage.createFromPath(file)
    if (!full.isEmpty()) img = fit(full, px)
  }
  return img && !img.isEmpty() ? img.toJPEG(px > THUMB_PX ? 85 : 80) : null
}

async function thumbnail(file: string): Promise<Buffer | null> {
  const st = await fsp.stat(file)
  const key = `${file}|${st.mtimeMs}|${st.size}`
  const hit = thumbs.get(key)
  if (hit) {
    thumbs.delete(key)
    thumbs.set(key, hit)
    return hit
  }
  const jpeg = await picture(file, THUMB_PX)
  if (jpeg) {
    thumbs.set(key, jpeg)
    if (thumbs.size > MAX_THUMBS) thumbs.delete(thumbs.keys().next().value!)
  }
  return jpeg
}

/** Small JPEGs of some of a dump's photos and videos, base64; null where none can be made. */
export async function thumbsForPhone(
  dumpId: string,
  names: string[]
): Promise<Record<string, string | null>> {
  const dump = await getDump(dumpId)
  return dump ? thumbsIn(dirOf(dump), names) : Object.fromEntries(names.map((n) => [n, null]))
}

async function thumbsIn(dir: string, names: string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  for (const name of names) {
    const file = await fileIn(dir, name).catch(() => null)
    const jpeg = file ? await thumbnail(file).catch(() => null) : null
    out[name] = jpeg ? jpeg.toString('base64') : null
  }
  return out
}

/** A photo (or a video's frame) for the phone's screen: a JPEG, base64. */
export async function viewForPhone(dumpId: string, name: string): Promise<{ jpeg: string }> {
  const jpeg = await picture(await mediaFile(dumpId, name), VIEW_PX)
  if (!jpeg) throw new Error(`${name} can't be shown on the phone: open it on the computer`)
  return { jpeg: jpeg.toString('base64') }
}

// ---------------------------------------------------------------- the rla-media: protocol

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  // QuickTime is MP4's parent format: the player takes it as MP4, but not as video/quicktime
  mov: 'video/mp4',
  webm: 'video/webm',
  '3gp': 'video/3gpp',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo'
}

const streamOf = (file: string, start?: number, end?: number): ReadableStream =>
  Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream

/** The file, or the part a Range header asks for (the video player seeks with them). */
async function fileResponse(file: string, range: string | null): Promise<Response> {
  const { size } = await fsp.stat(file)
  const headers = {
    'content-type': MIME[extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream',
    'accept-ranges': 'bytes',
    'cache-control': 'no-cache'
  }
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null
  if (!m || (!m[1] && !m[2])) {
    return new Response(streamOf(file), {
      headers: { ...headers, 'content-length': String(size) }
    })
  }
  // "bytes=100-", "bytes=100-199", or the last n bytes: "bytes=-500"
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (start > end || start >= size) {
    return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
  }
  return new Response(streamOf(file, start, end), {
    status: 206,
    headers: {
      ...headers,
      'content-length': String(end - start + 1),
      'content-range': `bytes ${start}-${end}/${size}`
    }
  })
}

/** Before the app is ready: rla-media: URLs load like https ones, and stream (videos seek). */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
    }
  ])
}

/**
 * Serves rla-media://<dump id>/<file name> (mediaUrl in src/shared/media.ts): the photo or video,
 * or with ?thumb=1 a small JPEG of it. Anything else is not found.
 */
export function serveMedia(): void {
  protocol.handle(MEDIA_SCHEME, async (req) => {
    try {
      const url = new URL(req.url)
      const file = await mediaFile(url.hostname, decodeURIComponent(url.pathname.slice(1)))
      if (!url.searchParams.has('thumb')) return await fileResponse(file, req.headers.get('range'))
      const jpeg = await thumbnail(file)
      return jpeg
        ? new Response(new Uint8Array(jpeg), {
            headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-cache' }
          })
        : new Response(null, { status: 404 })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}

// ---------------------------------------------------------------- for the agent

const pad = (n: number): string => String(n).padStart(2, '0')

/** "2026-12-09 14:12:03 UTC-6", on this computer's clock. */
function localTime(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${utcOffsetLabel(-d.getTimezoneOffset())}`
}

/** The analysis prompt's section on the photos and videos attached to the dump; none without any. */
export async function mediaPromptLines(dump: Dump): Promise<string[]> {
  const dir = dirOf(dump)
  const items = await listIn(dir)
  // the phone may still be sending some, and the user may add more while the agent works
  const more = `The user may add more while you work, from this app or from the FloorPilot phone app: list ${dir} again before you finish report.md, and look at any new photos.`
  if (!items.length) {
    return ['', '## Photos and videos from the site', `None are attached to the dump yet. ${more}`]
  }
  const shown = items.slice(0, 40)
  const photos = items.some((m) => m.kind === 'photo')
  return [
    '',
    '## Photos and videos from the site',
    `The user attached these to the dump, in ${dir}. The times are when they were taken, on the clock of the phone or computer that took them, not the robot's:`,
    ...shown.map((m) => `- ${m.name}: ${m.kind}, ${localTime(m.takenAt)}`),
    ...(items.length > shown.length ? [`- and ${items.length - shown.length} more`] : []),
    ...(photos
      ? [
          'Look at the photos when they can help: they may show the robot, its screen or lights, the floor and its QR codes, an obstacle or damage.'
        ]
      : []),
    more
  ]
}
