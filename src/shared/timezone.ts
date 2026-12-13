// Does a robot's clock run on its site's local time?
//
// A robot logs in the UTC offset set on it (params-v9.json pts_info.timeZone, a fixed offset such as
// "UTC-5:00"), and the library reads that offset from its log lines (Dump.utcOffsetMin). Its clock
// itself is kept right by NTP, so a wrong setting shifts every log time by whole hours while the
// instants stay right. The site's local time is its location's IANA time zone (Location.timeZone),
// taken at the moment the robot collected its logs so daylight saving time is followed. A location
// without one is compared with the offset most of its robots log in.

import type { Dump, Location, RobotClockResult, TimeZoneReport } from "./types";
import { collectedEpoch, utcOffsetLabel } from "./vos";
import { en, type Translate } from "./i18n";

/** Whether `zone` is an IANA time zone name this runtime knows (e.g. America/New_York). */
export function isTimeZone(zone: string): boolean {
  if (!zone.trim()) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone.trim() })
    return true
  } catch {
    return false
  }
}

/** A time zone's offset from UTC in minutes at an instant (-300 for New York in winter). */
export function zoneOffsetMin(zone: string, epoch: number): number | null {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(epoch)
      .find((p) => p.type === 'timeZoneName')?.value
    // "GMT-05:00", "GMT+05:30", or "GMT" for UTC itself
    const m = /^GMT(?:([+-])(\d{1,2}):?(\d{2})?)?$/.exec(name ?? '')
    if (!m) return null
    if (!m[1]) return 0
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0))
  } catch {
    return null
  }
}

/** A zone's offsets in January and July of `year`: different when it has daylight saving time. */
export function zoneSeasons(zone: string, year: number): { winter: number; summer: number } | null {
  const jan = zoneOffsetMin(zone, Date.UTC(year, 0, 15, 12))
  const jul = zoneOffsetMin(zone, Date.UTC(year, 6, 15, 12))
  if (jan === null || jul === null) return null
  // the southern hemisphere's summer is in January
  return { winter: Math.min(jan, jul), summer: Math.max(jan, jul) }
}

/** A robot's time zone setting ("UTC-7:00", pts_info.timeZone) -> -420; undefined otherwise. */
export function parseUtcOffset(s?: string): number | undefined {
  const m = s ? /^(?:UTC|GMT)\s*(?:([+-])\s*(\d{1,2})(?::?(\d{2}))?)?$/i.exec(s.trim()) : null
  if (!m) return undefined
  if (!m[1]) return 0
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0))
}

/** The time zone set on a robot, from its params-v9.json ("/PTS/basic_info" → pts_info.timeZone). */
export function ptsTimeZone(params: unknown): string | undefined {
  type Pts = { pts_info?: { timeZone?: unknown } } | undefined
  const p = params as (Record<string, Pts> & Pts) | null
  const tz = p?.['/PTS/basic_info']?.pts_info?.timeZone ?? p?.pts_info?.timeZone
  return typeof tz === 'string' && tz.trim() ? tz.trim() : undefined
}

/** The offset the robot logs in: read from its log lines, else from its time zone setting. */
function robotOffsetMin(dump: Pick<Dump, 'utcOffsetMin' | 'robot'>): number | undefined {
  return dump.utcOffsetMin ?? parseUtcOffset(dump.robot.timeZone)
}

/** The robots of one location by the offset they log in, from each robot's latest dump. */
export interface SiteClocks {
  /** Robots (IPs, or dump names without one) per offset, most robots first. */
  groups: { offsetMin: number; robots: string[] }[]
  /** Robots whose offset is known. */
  total: number
  /** The offset more than half of them (and at least 2) log in. */
  majority?: number
}

/** Each robot's latest dump (robots by IP; a dump without one counts as its own robot). */
export function latestPerRobot(dumps: Dump[]): Dump[] {
  const latest = new Map<string, Dump>()
  for (const d of dumps) {
    const key = d.ip ?? d.id
    const prev = latest.get(key)
    const at = d.collectedAt ?? d.addedAt
    if (!prev || at > (prev.collectedAt ?? prev.addedAt)) latest.set(key, d)
  }
  return [...latest.values()]
}

/** `dumps` must be one location's. */
export function siteClocks(dumps: Dump[]): SiteClocks {
  return groupClocks(
    latestPerRobot(dumps).map((d) => ({ name: d.ip ?? d.name, offsetMin: robotOffsetMin(d) }))
  )
}

/** Robots (one entry each) by the offset they log in; robots without one are left out. */
function groupClocks(robots: { name: string; offsetMin?: number }[]): SiteClocks {
  const by = new Map<number, string[]>()
  for (const r of robots) {
    if (r.offsetMin === undefined) continue
    by.set(r.offsetMin, [...(by.get(r.offsetMin) ?? []), r.name])
  }
  const groups = [...by]
    .map(([offsetMin, robots]) => ({ offsetMin, robots: robots.sort(compareIp) }))
    .sort((a, b) => b.robots.length - a.robots.length || b.offsetMin - a.offsetMin)
  const total = groups.reduce((n, g) => n + g.robots.length, 0)
  const top = groups[0]
  const majority =
    top && top.robots.length >= 2 && top.robots.length * 2 > total ? top.offsetMin : undefined
  return { groups, total, majority }
}

/** IPs in numeric order (10.0.2.9 before 10.0.2.10), other names after them. */
function compareIp(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  if (pa.length !== 4 || pb.length !== 4 || [...pa, ...pb].some(isNaN)) return a.localeCompare(b)
  for (let i = 0; i < 4; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

export type ClockCheck =
  /** The robot's offset isn't known, or the site's isn't (no time zone set, no majority). */
  | { status: 'unknown'; robotMin?: number }
  | {
      status: 'ok' | 'off'
      robotMin: number
      siteMin: number
      /** The location's time zone setting, or the offset most of its robots log in. */
      source: 'zone' | 'robots'
      zone?: string
      /** With source 'robots': how many of how many robots log in siteMin. */
      agree?: number
      total?: number
    }

/** A dump's robot clock against its site's local time when it collected the logs. */
export function clockCheck(
  dump: Dump,
  location: Pick<Location, 'timeZone'> | undefined,
  site: SiteClocks | undefined
): ClockCheck {
  const at = collectedEpoch(dump) ?? Date.parse(dump.addedAt)
  return compareClock(robotOffsetMin(dump), at, location, site)
}

/** The offset a robot in a time zone check logs in: what its clock showed, else its setting. */
function resultOffsetMin(r: RobotClockResult): number | undefined {
  return r.clockOffsetMin ?? parseUtcOffset(r.timeZone)
}

/** The robots of a time zone check by the offset they log in. */
export function reportClocks(report: TimeZoneReport): SiteClocks {
  return groupClocks(
    report.robots.map((r) => ({
      name: r.ip ?? r.code ?? String(r.no ?? '?'),
      offsetMin: resultOffsetMin(r)
    }))
  )
}

/** A robot of a time zone check against its site's local time when it was checked. */
export function resultCheck(
  r: RobotClockResult,
  report: TimeZoneReport,
  location: Pick<Location, 'timeZone'> | undefined,
  site: SiteClocks
): ClockCheck {
  return compareClock(resultOffsetMin(r), r.checkedAt ?? report.startedAt, location, site)
}

/**
 * A robot's offset against the site's local time at instant `at`: the location's time zone then,
 * else the offset most of the site's robots log in.
 */
function compareClock(
  robotMin: number | undefined,
  at: number,
  location: Pick<Location, 'timeZone'> | undefined,
  site: SiteClocks | undefined
): ClockCheck {
  if (robotMin === undefined) return { status: 'unknown' }
  const zone = location?.timeZone.trim()
  if (zone) {
    const siteMin = zoneOffsetMin(zone, at)
    if (siteMin !== null)
      return {
        status: robotMin === siteMin ? 'ok' : 'off',
        robotMin,
        siteMin,
        source: 'zone',
        zone
      }
  }
  if (site?.majority === undefined) return { status: 'unknown', robotMin }
  const agree = site.groups.find((g) => g.offsetMin === site.majority)?.robots.length
  return {
    status: robotMin === site.majority ? 'ok' : 'off',
    robotMin,
    siteMin: site.majority,
    source: 'robots',
    agree,
    total: site.total
  }
}

// The texts below are in English for the agent; the window passes its t() to have them translated.

/** "2 h", "30 min", "5 h 30 min". */
export function hoursText(min: number, t: Translate = en): string {
  const a = Math.abs(min)
  const h = Math.floor(a / 60)
  const m = a % 60
  return (
    [h && t('{n} h', { n: h }), m && t('{n} min', { n: m })].filter(Boolean).join(' ') ||
    t('{n} min', { n: 0 })
  )
}

/** "America/New_York, UTC-5" or "UTC-5 like 4 of 5 robots here": what the robot is compared with. */
export function siteClockText(
  c: Extract<ClockCheck, { status: 'ok' | 'off' }>,
  t: Translate = en
): string {
  return c.source === 'zone'
    ? `${c.zone}, ${utcOffsetLabel(c.siteMin)}`
    : t('{offset}, like {agree} of {total} robots here', {
        offset: utcOffsetLabel(c.siteMin),
        agree: c.agree ?? '?',
        total: c.total ?? '?'
      })
}

/** The check in a sentence, e.g. "2 h behind the site's local time (America/New_York, UTC-5). …" */
export function clockCheckText(c: ClockCheck, t: Translate = en): string {
  if (c.status === 'unknown') {
    return c.robotMin === undefined
      ? t('The robot’s UTC offset was not found in the dump.')
      : t("Set the location's time zone to check it against the site's local time.")
  }
  const site = siteClockText(c, t)
  if (c.status === 'ok') return t("Matches the site's local time ({site}).", { site })
  const d = c.robotMin - c.siteMin
  const hours = hoursText(d, t)
  return d < 0
    ? t(
        "{hours} behind the site's local time ({site}). Its log times read that much earlier than the site's clocks.",
        { hours, site }
      )
    : t(
        "{hours} ahead of the site's local time ({site}). Its log times read that much later than the site's clocks.",
        { hours, site }
      )
}
