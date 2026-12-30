import { app, BrowserWindow } from 'electron'
import { EventEmitter } from 'events'
import { constants as fsConstants, promises as fsp } from 'fs'
import { dirname, isAbsolute, join, relative, resolve } from 'path'
import type { Readable } from 'stream'
import { randomBytes } from 'crypto'

export const paths = {
  get userData(): string {
    return app.getPath('userData')
  },
  get data(): string {
    return join(app.getPath('userData'), 'data')
  },
  get skills(): string {
    return join(app.getPath('userData'), 'skills')
  },
  get analyses(): string {
    return join(app.getPath('userData'), 'analyses')
  },
  get defaultLibrary(): string {
    return join(app.getPath('userData'), 'library')
  },
  get locationLibraries(): string {
    return join(app.getPath('userData'), 'libraries')
  },
  /** Where extracted archives are moved when no backup folder is set (Settings). */
  get archiveBackups(): string {
    return join(app.getPath('userData'), 'archive-backups')
  }
}

export async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p)
    return true
  } catch {
    return false
  }
}

/**
 * Moves a file, keeping its modified time. To another drive, where it can't be renamed, it is
 * copied and the original deleted; when the original can't go (open elsewhere?), it stays where it
 * was and the copy goes.
 */
export async function moveFile(from: string, to: string): Promise<void> {
  try {
    await fsp.rename(from, to)
    return
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
  }
  const st = await fsp.stat(from)
  await fsp.copyFile(from, to, fsConstants.COPYFILE_EXCL)
  await fsp.utimes(to, st.atime, st.mtime).catch(() => undefined)
  try {
    await fsp.rm(from, { force: true })
  } catch (e) {
    await fsp.rm(to, { force: true })
    throw e
  }
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

/** Atomic-ish JSON write (temp file + rename). */
export async function writeJson(file: string, data: unknown): Promise<void> {
  await fsp.mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await fsp.rename(tmp, file)
}

/** True when `child` is `parent` or inside it. */
export function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** Join a user-supplied relative path onto base, refusing to escape base. */
export function safeJoin(base: string, rel: string): string {
  const target = resolve(base, rel)
  if (!isInside(base, target)) throw new Error(`Path escapes its folder: ${rel}`)
  return target
}

/** Every broadcast, for main-process listeners too (the phone link follows downloads with it). */
export const mainEvents = new EventEmitter()
mainEvents.setMaxListeners(0)

export function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, ...args)
  }
  mainEvents.emit(channel, ...args)
}

/** A JSON object read loosely: not null, not an array. */
export type Rec = Record<string, unknown>
export const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Hands `onLine` each line a program prints to `out`, trimmed, without the blank ones. */
export function readLines(out: Readable, onLine: (line: string) => void): void {
  let buf = ''
  // decoded as one stream, so a character split between two chunks stays whole
  out.setEncoding('utf8').on('data', (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) onLine(line)
    }
  })
}

export function nowIso(): string {
  return new Date().toISOString()
}

/** "812 KB", "12.3 MB", "1.20 GB". */
export function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function shortId(): string {
  return randomBytes(3).toString('hex')
}

/** `s` as a file name: without what Windows refuses in one. */
export const safeFileName = (s: string): string =>
  [...s]
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
    .join('')
    .trim()
    .replace(/[. ]+$/, '')

export function slugify(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}
