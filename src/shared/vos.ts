// VOS error-history helpers shared by the main process (agent prompt) and the renderer (panel).
//
// Times are compared as wall-clock strings ("YYYY-MM-DD HH:mm:ss"): the dump's collection time comes
// from its folder name (robot-local) and VOS shows error times in the VOS client's local time. The
// converters below treat a wall time as if it were UTC, so differences come out right without
// involving this machine's time zone.

import type { VosFault } from "./types";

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

export interface FaultWindow {
  from: number
  to: number
}

export function faultWindow(collectedAt: string, hoursBefore: number): FaultWindow | null {
  const c = wallToMs(collectedAt)
  if (c === null) return null
  return { from: c - hoursBefore * 3600e3, to: c + VOS_AFTER_MINUTES * 60e3 }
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
    const span = faultSpan(f)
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

export function faultStateLabel(state: number | null): string {
  return state === 1 ? 'active' : state === 0 ? 'cleared' : ''
}

/** One-line summary of a fault for prompts. */
export function faultLine(f: VosFault): string {
  const parts = [
    `${f.startTime ?? '?'}${f.endTime ? ` -> ${f.endTime}` : ''}`,
    f.code || '(no code)',
    f.level && `level ${f.level}`,
    faultStateLabel(f.state),
    f.duration && `duration ${f.duration}`,
    f.x && f.y ? `at ${f.x},${f.y}` : '',
    f.desc
  ]
  return parts.filter(Boolean).join(' | ')
}
