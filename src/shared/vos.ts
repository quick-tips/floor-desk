// VOS error-history helpers shared by the main process (agent prompt) and the renderer (panel).
//
// Three clocks meet here. VOS sends error times in UTC, and this app shows them on this computer's
// clock (startTime/endTime) and keeps the instant too (startAt/endAt). A dump's collection time is on
// the robot's clock, whose UTC offset the library reads from the dump (utcOffsetMin). Comparing an
// error with a collection therefore goes through epoch ms (faultWindow, faultsInWindow).
// Wall-clock strings ("YYYY-MM-DD HH:mm:ss") are handled as if they were UTC (wallToMs), so
// differences between two walls on the same clock come out right without any time zone.

import type { Dump, VosEventTraceMissing, VosFault } from "./types";
import { en, type Translate } from "./i18n";

/** Minutes after the collection time still counted as "around the collection". */
export const VOS_AFTER_MINUTES = 10
/** Extra hours fetched and cached on each side, in case the VOS clock is in another time zone. */
export const VOS_MARGIN_HOURS = 24

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/

/** Wall time -> milliseconds (as if UTC), or null when it isn't a wall time. */
export function wallToMs(s?: string | null): number | null {
  const m = s ? WALL_RE.exec(s) : null
  if (!m) return null
  return Date.UTC(
    +m[1],
    +m[2] - 1,
    +m[3],
    +m[4],
    +m[5],
    +(m[6] ?? 0),
    +(m[7] ?? '0').padEnd(3, '0')
  )
}

/** This machine's local clock reading of a Date, in wallToMs's scale. */
export function wallMsOf(d: Date): number {
  return Date.UTC(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
    d.getMilliseconds()
  )
}

/** Inverse of wallMsOf: a wall time (this machine's local clock) -> epoch ms. */
export function epochOfWall(ms: number): number {
  const d = new Date(ms)
  return new Date(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
    d.getUTCMilliseconds()
  ).getTime()
}

/** Milliseconds from wallToMs -> "YYYY-MM-DD HH:mm:ss". */
export function msToWall(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

/** "UTC-7", "UTC+5:30", "UTC" for an offset in minutes. */
export function utcOffsetLabel(min: number): string {
  if (min === 0) return 'UTC'
  const a = Math.abs(min)
  const mm = a % 60
  return `UTC${min < 0 ? '-' : '+'}${Math.floor(a / 60)}${mm ? `:${String(mm).padStart(2, '0')}` : ''}`
}

/** An instant on a clock `offsetMin` from UTC, as "YYYY-MM-DD HH:mm:ss.SSS". */
export function wallAtOffset(epoch: number, offsetMin: number): string {
  return new Date(epoch + offsetMin * 60e3).toISOString().slice(0, 23).replace('T', ' ')
}

/** An instant on this computer's clock, as "YYYY-MM-DD HH:mm:ss". */
export function wallHere(epoch: number): string {
  return msToWall(wallMsOf(new Date(epoch)))
}

/**
 * The instant the robot collected the dump's logs: its collection time read on the robot's clock,
 * or on this computer's clock when the dump doesn't say the robot's UTC offset.
 */
export function collectedEpoch(dump: Pick<Dump, 'collectedAt' | 'utcOffsetMin'>): number | null {
  const wall = wallToMs(dump.collectedAt)
  if (wall === null) return null
  return dump.utcOffsetMin === undefined ? epochOfWall(wall) : wall - dump.utcOffsetMin * 60e3
}

/**
 * The robot's clock, which its log timestamps are on: reading a wall time on it as an instant, and
 * an instant as a wall time on it. Without the robot's UTC offset, this computer's clock stands in
 * (as for collectedEpoch), and `known` is false.
 */
export interface RobotClock {
  known: boolean
  /** "UTC-7", or "this computer's clock" when the robot's offset isn't known. */
  label: string
  /** "YYYY-MM-DD HH:mm[:ss]" on the robot's clock -> epoch ms; null when it isn't a wall time. */
  toEpoch(wall: string): number | null
  /** Epoch ms -> "YYYY-MM-DD HH:mm:ss" on the robot's clock. */
  format(epoch: number): string
}

export function robotClock(dump: Pick<Dump, 'utcOffsetMin'>): RobotClock {
  const offset = dump.utcOffsetMin
  if (offset === undefined) {
    return {
      known: false,
      label: "this computer's clock",
      toEpoch: (wall) => {
        const w = wallToMs(wall)
        return w === null ? null : epochOfWall(w)
      },
      format: wallHere
    }
  }
  return {
    known: true,
    label: utcOffsetLabel(offset),
    toEpoch: (wall) => {
      const w = wallToMs(wall)
      return w === null ? null : w - offset * 60e3
    },
    format: (epoch) => wallAtOffset(epoch, offset).slice(0, 19)
  }
}

/** Epoch-ms window around a dump's collection. */
export interface FaultWindow {
  from: number
  to: number
}

export function faultWindow(
  dump: Pick<Dump, 'collectedAt' | 'utcOffsetMin'>,
  hoursBefore: number
): FaultWindow | null {
  const c = collectedEpoch(dump)
  if (c === null) return null
  return { from: c - hoursBefore * 3600e3, to: c + VOS_AFTER_MINUTES * 60e3 }
}

/**
 * Start and end of a fault as epoch ms: VOS's instants, or its wall times read on this computer's
 * clock (caches fetched before startAt existed). An active fault without an end lasts until now.
 */
export function faultInstants(f: VosFault): [number, number] | null {
  const s = instantOf(f.startAt, f.startTime)
  if (s === null) return null
  const e = instantOf(f.endAt, f.endTime)
  return [s, e ?? (f.state === 1 ? Number.POSITIVE_INFINITY : s)]
}

/** VOS's instant, else the stored wall time read on this computer's clock. */
function instantOf(epoch: number | null | undefined, wall: string | null): number | null {
  if (typeof epoch === 'number') return epoch
  const w = wallToMs(wall)
  return w === null ? null : epochOfWall(w)
}

/** Start and end of a fault in ms; an active fault without an end time lasts until now. */
export function faultSpan(f: VosFault): [number, number] | null {
  const s = wallToMs(f.startTime)
  if (s === null) return null
  const e = wallToMs(f.endTime)
  return [s, e ?? (f.state === 1 ? Number.POSITIVE_INFINITY : s)]
}

/** Faults that were active at some point inside the window. */
export function faultsInWindow(faults: VosFault[], w: FaultWindow): VosFault[] {
  return faults.filter((f) => {
    const span = faultInstants(f)
    return span !== null && span[0] <= w.to && span[1] >= w.from
  })
}

/** One error of a robot across refetches, which return new objects (and may add its end time). */
export function sameFault(f: VosFault): string {
  return `${f.logId ?? ''}|${f.code}|${f.startTime}`
}

/** Identifies one error-log download (progress events and the renderer's download list). */
export function errorLogKey(vin: string, f: VosFault): string {
  return `${vin}|${f.logId ?? ''}`
}

/** In English for prompts; the window passes its t(). */
export function faultStateLabel(state: number | null, t: Translate = en): string {
  return state === 1 ? t('active') : state === 0 ? t('cleared') : ''
}

/** Why a VOS server shows no Event Trace (in English for the agent unless given a t()). */
export function eventTraceMissingText(m: VosEventTraceMissing, t: Translate = en): string {
  return m.serverVersion
    ? t(
        'This VOS server has no Event Trace: it came with VOS server {since}, and this server runs {version}. Upgrade the VOS server to see faults, VOS operations and hardware events here.',
        { since: m.since, version: m.serverVersion }
      )
    : t(
        'This VOS server has no Event Trace: it came with VOS server {since}. Upgrade the VOS server to see faults, VOS operations and hardware events here.',
        { since: m.since }
      )
}

/**
 * One-line summary of a fault for prompts. With `offsetMin`, its times are on a clock that far from
 * UTC (e.g. the robot's); otherwise as stored, on this computer's clock.
 */
export function faultLine(f: VosFault, offsetMin?: number): string {
  const at = (epoch: number | null | undefined, wall: string | null): string | null => {
    if (offsetMin === undefined) return wall
    const t = instantOf(epoch, wall)
    return t === null ? wall : wallAtOffset(t, offsetMin)
  }
  const start = at(f.startAt, f.startTime)
  const end = at(f.endAt, f.endTime)
  const parts = [
    `${start ?? '?'}${end ? ` -> ${end}` : ''}`,
    f.code || '(no code)',
    f.level && `level ${f.level}`,
    faultStateLabel(f.state),
    f.duration && `duration ${f.duration}`,
    f.x && f.y ? `at ${f.x},${f.y}` : '',
    f.desc
  ]
  return parts.filter(Boolean).join(' | ')
}

const ALNUM_MODEL_RE = /^[A-Za-z]+\d+[A-Za-z0-9]*$/
const SKU_MODEL_RE = /^([A-Za-z]+\d+)[A-Za-z]*-/
const GENERIC_PREFIX = new Set(['AGV', 'AMR', 'BOT', 'ROBOT'])

function modelKind(raw: string | undefined, categories: ReadonlySet<string>): string | undefined {
  const s = raw?.trim()
  if (!s) return undefined
  if (ALNUM_MODEL_RE.test(s)) return s.toUpperCase()
  const sku = SKU_MODEL_RE.exec(s)
  if (sku) return sku[1].toUpperCase()
  if (s.includes('-')) {
    const head = s.split('-')[0].trim()
    return head && !categories.has(head.toUpperCase()) ? head : undefined
  }
  return categories.has(s.toUpperCase()) ? undefined : s
}

/**
 * A robot's model kind (e.g. "M5", "C56", "M100") from VOS's robot fields: explicit model name,
 * `<kind>_<n>` robot code (e.g. "M5_6"), `/faas/sys/getRobotsInfo` type/SKU (e.g. "M5F-XBDQSCX-82"),
 * or an alphanumeric model in `/faas/sys/allip` categories. Plain chassis categories ("QINGLUAN",
 * "QL") stay out so they don't duplicate the category dropdowns.
 */
export function botKindOf(
  input: {
    code?: string
    modelName?: string
    model?: string
    type?: string
    subType?: string
  },
  categories: ReadonlySet<string> = new Set()
): string | undefined {
  const explicit = modelKind(input.modelName, categories)
  if (explicit) return explicit

  const parts = input.code?.trim().split(/[_-]/) ?? []
  for (let i = parts.length - 2; i >= 0; i--) {
    if (ALNUM_MODEL_RE.test(parts[i])) return parts[i].toUpperCase()
  }

  const fromModel = modelKind(input.model, categories)
  if (fromModel) return fromModel

  for (const cat of [input.subType, input.type]) {
    const s = cat?.trim()
    if (s && ALNUM_MODEL_RE.test(s)) return s.toUpperCase()
  }

  if (parts.length >= 2 && /^[A-Za-z]{2,}$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
    const p = parts[0].toUpperCase()
    if (!GENERIC_PREFIX.has(p) && !categories.has(p)) return p
  }
  return undefined
}
