import {
  DEFAULT_PICKS_DAYS_OFF,
  type PicksCountSrc,
  type PicksData,
  type PicksSeasonSetting,
  type PicksWorkRow
} from '../../../shared/types'

export const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
export const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`)
export const MILESTONE_STEP = 1000
export const MILESTONES = Array.from({ length: 20 }, (_, i) => (i + 1) * MILESTONE_STEP)

export const fmt = (n: number): string => Number(n).toLocaleString('en-US')

export const pct = (a: number, b: number, dp = 1): string =>
  b ? `${((100 * a) / b).toFixed(dp)}%` : '–'

export const sum = (arr: readonly (number | null | undefined)[]): number =>
  arr.reduce<number>((acc, v) => acc + (v || 0), 0)

export const dayOf = (s: string): number => new Date(`${s}T12:00:00`).getDay()

/** A day with little or no picking: one of the location's days off (Fri & Sat unless set). */
export const isOff = (s: string, offDays: readonly number[] = DEFAULT_PICKS_DAYS_OFF): boolean =>
  offDays.includes(dayOf(s))

/**
 * Weekdays (0 = Sunday) as text: a run reads "Sun–Thu" or "Fri & Sat", others "Mon, Wed & Fri";
 * all seven are "every day", none ''.
 */
export function weekdaysText(days: readonly number[]): string {
  const set = new Set(days.filter((d) => d >= 0 && d <= 6))
  if (set.size === 7) return 'every day'
  if (set.size === 0) return ''
  const start = [...set].find((d) => !set.has((d + 6) % 7))
  if (start !== undefined) {
    let len = 0
    while (set.has((start + len) % 7)) len++
    if (len === set.size) {
      const last = DOW[(start + len - 1) % 7]
      if (len === 1) return DOW[start]
      return len === 2 ? `${DOW[start]} & ${last}` : `${DOW[start]}–${last}`
    }
  }
  const names = [...set].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DOW[d])
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`
}

export const shortDay = (s: string): string =>
  new Date(`${s}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export const hourLabel = (h: number): string =>
  h % 24 === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`

export function clockText(t: number): string {
  const m = Math.round(t * 60)
  const h = Math.floor(m / 60) % 24
  const mm = m % 60
  return `${h % 12 || 12}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

export function addDays(s: string, k: number): string {
  const d = new Date(`${s}T12:00:00`)
  d.setDate(d.getDate() + k)
  return d.toISOString().slice(0, 10)
}

export const monthOf = (s: string): string => s.slice(0, 7)

export const monthName = (m: string): string =>
  new Date(`${m}-01T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

export function inPeriod(d: string, p: string, today: string, avgDays: number): boolean {
  if (p === 'all') return true
  if (p === 'last') return d >= addDays(today, -avgDays)
  return monthOf(d) === p
}

export function monthsIn(days: readonly string[]): string[] {
  return [...new Set(days.map(monthOf))].sort().reverse()
}

export function periodOptions(
  days: readonly string[],
  withLast: boolean,
  avgDays: number
): [string, string][] {
  const ms = monthsIn(days)
  const out: [string, string][] = []
  if (withLast) out.push(['last', `Last ${avgDays} days`])
  for (const m of ms) out.push([m, monthName(m)])
  if (withLast) out.push(['all', 'All days'])
  return out
}

export function liveHours(arr: readonly number[], t: number): (number | null)[] {
  const upTo = Math.floor(t)
  return arr.map((v, h) => (h <= upTo ? v : null))
}

export interface PicksModel {
  /** The location's days off (0 = Sunday). */
  offDays: number[]
  isOff: (day: string) => boolean
  /** Picking days as text, e.g. "Sun–Thu". */
  workDaysText: string
  /** Days off as text, e.g. "Fri & Sat" ('' when there are none). */
  offDaysText: string
  today: string
  t: number
  avgDays: number
  todayHrs: (number | null)[]
  todayTotal: number
  past: [string, number][]
  dailyRows: [string, number][]
  yesterday: [string, number]
  avg: { avg: number; n: number }
  record: [string, number]
  goal: number
  planHour: number[]
  planCum: number[]
  shiftStart: number
  shiftEnd: number
  planAt: (hour: number) => number
}

export function computePicksModel(data: PicksData): PicksModel {
  const offDays = data.off_days ?? DEFAULT_PICKS_DAYS_OFF
  const isOffDay = (d: string): boolean => isOff(d, offDays)
  const today = data.today
  const t = data.now_hour
  const avgDays = data.avg_days || 30
  const rawToday = data.hourly[today] ?? Array<number>(24).fill(0)
  const todayHrs = liveHours(rawToday, t)
  const todayTotal = sum(todayHrs)
  const past = data.daily.filter(([d]) => d < today)
  const dailyRows: [string, number][] = [...past, [today, todayTotal]]
  const yesterday: [string, number] = past[past.length - 1] ?? [today, 0]

  const from = addDays(today, -avgDays)
  const avgRows = past.filter(([d, v]) => d >= from && !isOffDay(d) && v > 0)
  const avg = {
    avg: avgRows.length ? sum(avgRows.map((x) => x[1])) / avgRows.length : 0,
    n: avgRows.length
  }

  const record = past.reduce<[string, number]>((m, r) => (r[1] > m[1] ? r : m), ['', 0])
  const goal = Math.max(1, record[1])

  // Typical shape of a picking day: each hour's share from full picking days before today
  const full = Object.keys(data.hourly).filter(
    (d) => d >= from && d < today && !isOffDay(d) && sum(data.hourly[d]) > 2500
  )
  const share = full.length
    ? Array.from(
        { length: 24 },
        (_, h) => sum(full.map((d) => data.hourly[d][h] / sum(data.hourly[d]))) / full.length
      )
    : Array.from({ length: 24 }, (_, h) => (h >= 7 && h <= 21 ? 1 / 15 : 0))

  const planHour = share.map((x) => Math.round(goal * x))
  const planCum = planHour.map((_, h) => sum(planHour.slice(0, h + 1)))
  const firstPos = planHour.findIndex((v) => v > 0)
  const lastRev = [...planHour].reverse().findIndex((v) => v > 0)
  const shiftStart = Math.max(0, firstPos)
  const shiftEnd = 23 - Math.max(0, lastRev)

  const planAt = (hour: number): number => {
    const h = Math.floor(hour)
    const f = hour - h
    return (h > 0 ? planCum[Math.min(h, 24) - 1] : 0) + (h < 24 ? (planHour[h] || 0) * f : 0)
  }

  return {
    offDays: [...offDays],
    isOff: isOffDay,
    workDaysText: weekdaysText([0, 1, 2, 3, 4, 5, 6].filter((d) => !offDays.includes(d))),
    offDaysText: weekdaysText(offDays),
    today,
    t,
    avgDays,
    todayHrs,
    todayTotal,
    past,
    dailyRows,
    yesterday,
    avg,
    record,
    goal,
    planHour,
    planCum,
    shiftStart,
    shiftEnd,
    planAt
  }
}

const W_TYPES = ['mix', 'bin', 'shelf'] as const

export function workName(cat: string): string {
  if (cat === 'mix') return 'Mix'
  if (cat === 'bin') return 'Bin'
  if (cat === 'shelf') return 'Shelf'
  if (cat === 'orders') return 'Orders'
  return cat
}

export function getWorkRows(data: PicksData): PicksWorkRow[] {
  const rows = data.work?.rows ?? []
  const by = Object.fromEntries(rows.map((r) => [r.cat, r]))
  const zero = (cat: string): PicksWorkRow => ({
    cat,
    orders: 0,
    open_orders: 0,
    waiting: 0,
    working: 0,
    complete: 0,
    short: 0,
    rollback: 0
  })
  // Central Control has its own rows (no mix / bin / shelf order types).
  if (rows.length && !rows.some((r) => (W_TYPES as readonly string[]).includes(r.cat))) return rows
  return [
    ...W_TYPES.map((c) => by[c] ?? zero(c)),
    ...rows.filter((r) => !(W_TYPES as readonly string[]).includes(r.cat))
  ]
}

export interface WorkTotals extends PicksWorkRow {
  todo: number
}

export function getWorkTotals(rows: readonly PicksWorkRow[]): WorkTotals {
  const tot: WorkTotals = {
    cat: 'Total',
    orders: 0,
    open_orders: 0,
    waiting: 0,
    working: 0,
    complete: 0,
    short: 0,
    rollback: 0,
    todo: 0
  }
  for (const r of rows) {
    tot.orders += r.orders
    tot.open_orders += r.open_orders
    tot.waiting += r.waiting
    tot.working += r.working
    tot.complete += r.complete
    tot.short += r.short
    tot.rollback += r.rollback
  }
  tot.todo = tot.waiting + tot.working
  return tot
}

export function srcText(s?: PicksCountSrc): string {
  if (!s || s.src === 'central') return ''
  if (s.src === 'quicktron') return " · today's count from Quicktron (R4 check pending)"
  const since = s.since
    ? `, ${s.since > 0 ? '+' : '−'}${fmt(Math.abs(s.since))} from Quicktron since`
    : ''
  return ` · today: R4 ${fmt(s.r4 ?? 0)} at ${s.checked ?? ''}${since}`
}

export function reloadText(reloadMinutes: number): string {
  const sec = Math.round((reloadMinutes || 0.5) * 60)
  if (sec === 60) return 'minute'
  if (sec % 60 === 0) return `${sec / 60} minutes`
  return `${sec} seconds`
}

export type ActiveSeason = '' | 'fall' | 'christmas'

export function resolveSeason(data: PicksData | null, setting: PicksSeasonSetting): ActiveSeason {
  if (setting === 'none') return ''
  if (setting === 'fall') return 'fall'
  if (setting === 'christmas') return 'christmas'
  const srv = data?.season
  if (srv === 'fall' || srv === 'christmas') return srv
  return ''
}

export type BuddyMood = 'start' | 'behind' | 'pace' | 'ahead' | 'goal' | 'over'

export interface BuddyInfo {
  count: number
  diff: number
  need: number
  proj: number
  goal: number
}

export const PB_GLOW: Record<BuddyMood, string> = {
  start: '#8f84ff',
  behind: '#ffb547',
  pace: '#8f84ff',
  ahead: '#34d27b',
  goal: '#ffd54a',
  over: '#6a7186'
}

export const M5_LED: Record<BuddyMood, string> = {
  start: '#8f84ff',
  behind: '#ffb547',
  pace: '#8f84ff',
  ahead: '#34d27b',
  goal: '#ffd54a',
  over: '#6a7186'
}

export function buddyMood(
  count: number,
  goal: number,
  dayOver: boolean,
  t: number,
  shiftStart: number,
  plan: number
): BuddyMood {
  const diff = count - plan
  if (count > goal) return 'goal'
  if (dayOver) return 'over'
  if (t < shiftStart + 0.25) return 'start'
  if (diff >= plan * 0.03) return 'ahead'
  if (diff > -plan * 0.03) return 'pace'
  return 'behind'
}

export function buddyLines(
  mood: BuddyMood,
  x: BuddyInfo,
  season: ActiveSeason
): [[string, string], [string, string]] {
  const sign = (v: number): string => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`
  const base: Record<BuddyMood, [[string, string], [string, string]]> = {
    start: [
      ['Good morning, team!', 'first picks coming in'],
      ["Let's do this!", `${fmt(x.goal)} is the record to beat`]
    ],
    behind: [
      ['Let’s catch up! 💪', `${fmt(Math.abs(x.diff))} to get back on pace`],
      ['We can do this!', x.need ? `${fmt(x.need)} an hour beats the record` : 'every pick counts']
    ],
    pace: [
      ['Right on track!', 'keep this rhythm'],
      ['Nice and steady 👍', `${sign(x.diff)} vs plan`]
    ],
    ahead: [
      ["We're flying! 🚀", `${sign(x.diff)} ahead of record pace`],
      ['Keep it up, team!', x.proj ? `on pace for ${fmt(x.proj)}` : 'record pace beaten']
    ],
    goal: [
      ['New record today! 🏆', `${fmt(x.count)} picks · old record ${fmt(x.goal)}`],
      ['Champions!', 'every pick is a new high']
    ],
    over: [
      ['Great work today!', `${fmt(x.count)} picks · see you tomorrow`],
      ['Time to recharge… zzz', 'shift is over']
    ]
  }

  const pair = base[mood]
  if (season === 'christmas') {
    const xmasFirst: Record<BuddyMood, [string, string]> = {
      start: ['Ho ho ho, team! 🎅', 'first picks coming in'],
      behind: ['Sleigh it — let’s catch up! 🛷', `${fmt(Math.abs(x.diff))} to get back on pace`],
      pace: ['Jingle all the way 🔔', `${sign(x.diff)} vs plan`],
      ahead: ['Santa-sleigh speed! 🛷✨', `${sign(x.diff)} ahead of record pace`],
      goal: ['Best gift ever: a record! 🎁🏆', `${fmt(x.count)} picks · old record ${fmt(x.goal)}`],
      over: ['Silent night… 🌙', `${fmt(x.count)} picks today`]
    }
    return [xmasFirst[mood], pair[1]]
  }
  if (season === 'fall') {
    const fallFirst: Record<BuddyMood, [string, string]> = {
      start: ['Fall in, team! 🍂', 'first picks coming in'],
      behind: ['Leaf it all on the floor! 🍁', `${fmt(Math.abs(x.diff))} to get back on pace`],
      pace: ['Smooth as apple cider 🍎', `${sign(x.diff)} vs plan`],
      ahead: ['Falling for these numbers! 🍂', `${sign(x.diff)} ahead of record pace`],
      goal: ['Record harvest! 🌽🏆', `${fmt(x.count)} picks · old record ${fmt(x.goal)}`],
      over: ['Rake in the rest tomorrow! 🍁', `${fmt(x.count)} picks today`]
    }
    return [fallFirst[mood], pair[1]]
  }
  return pair
}
