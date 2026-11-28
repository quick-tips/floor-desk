// Builds the Quicktron Picks data from Quicktron Central Control (the RCS/WES web app, e.g.
// http://10.0.2.253) by counting completed orders: WES picking orders by their actual delivery time.
//
// Endpoints (taken from the Central Control web app; no login was needed on the sites seen so far):
//   GET  /api/auth/user/warehouse                                   -> {success, data: [{id, state}]}
//   POST /api/wes/warehouse/<id>/picking-order/list                 -> {success, data: [order], totalCount}
//        {pageNum, pageSize, query: {actualDeliverDateBegin, actualDeliverDateEnd}}  ("YYYY-MM-DD HH:mm:ss")
//   GET  /api/wes/warehouse/<id>/picking-order/query/state/quantity -> {success, data: [{first: state, second: n}]}
//
// Times are the site's local time; days and hours are cut with this computer's clock and time zone.
// The 2026-10 Central Control build adds 24 h to actualDeliverDateEnd and reads it as exclusive.
// detectEnd() works out how the server reads it, so the counts stay right if a later build fixes that.
//
// Each count is one request that Central Control answers by scanning its orders, so the counts are
// cached per location: an hour that is over is never asked again, and a refresh only asks for the
// current hour. The first load asks for each day's total and today's hours (about 150 requests).
// Past days get their hourly counts a few days at a time over the next refreshes, within
// BACKFILL_BUDGET_MS each (about 20 minutes for 4 months of history).

import type { PicksData, PicksTestResult, PicksWork } from '../shared/types'
import { readJson, writeJson } from './util'

const TIMEOUT_MS = 15000
/** Requests sent to Central Control at once. */
const CONCURRENCY = 6
/** How far back the first load looks for completed orders. */
const HISTORY_DAYS = 400
/** Hourly backfill of past days stops starting new batches once a call has taken this long. */
const BACKFILL_BUDGET_MS = 4000
/** Past days per backfill batch (24 requests each). */
const BACKFILL_BATCH_DAYS = 2
/** An hour's count is kept for good this long after it ends, in case the two clocks differ a little. */
const SETTLE_MS = 10 * 60_000
const DAY_MS = 86_400_000
/** How long a detected end-of-range behavior is trusted before it is checked again. */
const END_MODE_TTL_MS = 30 * 60_000

const isRec = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const fmtN = (n: number): string => n.toLocaleString('en-US')

/** "10.0.2.253", "http://http://10.0.2.253" or a page URL of the web app -> "http://10.0.2.253". */
export function normalizeCentralServer(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  const schemes = /^(?:https?:\/*)+/i.exec(s)?.[0] ?? ''
  const proto = /https:\/*$/i.test(schemes) ? 'https' : 'http'
  const rest = s.slice(schemes.length)
  try {
    const u = new URL(`${proto}://${rest}`)
    return `${u.protocol}//${u.host}`
  } catch {
    return `${proto}://${rest.replace(/[/?#].*$/, '')}`
  }
}

// ---------------------------------------------------------------- HTTP

async function call<T extends Record<string, unknown>>(
  server: string,
  path: string,
  body?: unknown
): Promise<T> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${server}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal
    })
  } catch (e) {
    const timedOut = signal.aborted || (e instanceof Error && e.name === 'TimeoutError')
    throw new Error(
      `Can't reach Central Control at ${server}: ${timedOut ? `no answer in ${TIMEOUT_MS / 1000} s` : errMsg(e)}. Are you on the site network?`,
      { cause: e }
    )
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `Central Control at ${server} asks for a login (HTTP ${res.status}); reading it with a login is not supported yet`
    )
  }
  if (!res.ok)
    throw new Error(`Central Control at ${server} answered HTTP ${res.status} for ${path}`)
  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new Error(
      `${server} did not answer ${path} with JSON. Is this the Central Control address?`
    )
  }
  if (!isRec(json) || json.success !== true) {
    const why = !isRec(json)
      ? ''
      : typeof json.message === 'string'
        ? json.message
        : isRec(json.error) && typeof json.error.desc === 'string'
          ? json.error.desc
          : ''
    throw new Error(`Central Control refused ${path}${why ? `: ${why}` : ''}`)
  }
  return json as T
}

/** The warehouse the web app opens with: the first effective one the server lists. */
async function warehouseOf(server: string): Promise<string> {
  const r = await call<{ data?: unknown }>(server, '/api/auth/user/warehouse')
  const list = Array.isArray(r.data) ? r.data.filter(isRec) : []
  const wh = list.find((w) => w.state === 'effective') ?? list[0]
  const id = wh?.id ?? wh?.warehouseCode
  return typeof id === 'number' || (typeof id === 'string' && id) ? String(id) : '1'
}

// ---------------------------------------------------------------- local time

const p2 = (n: number): string => String(n).padStart(2, '0')
const ymd = (d: Date): string => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`

/** Local time in the server's format, "2026-11-28 15:09:38". */
function stamp(ms: number): string {
  const d = new Date(ms)
  return `${ymd(d)} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`
}

/** Start of hour `h` of a day (h = 24 is the next midnight); local time, so DST days work too. */
function hourStart(day: string, h: number): number {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d, h).getTime()
}

function addDays(day: string, k: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return ymd(new Date(y, m - 1, d + k))
}

/** "2026-11-28 15:09:38.0" (server local time) -> epoch ms. */
function parseStamp(s: string): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/.exec(s)
  if (!m) return null
  const [y, mo, d, h, mi, se] = m.slice(1).map(Number)
  return new Date(y, mo - 1, d, h, mi, se).getTime()
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Sat 28 Nov 2026, 3:33 PM", as the Picks dashboard server writes it. */
function generatedText(d: Date): string {
  const h = d.getHours()
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}, ${h % 12 || 12}:${p2(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`
}

// ---------------------------------------------------------------- counting

/** How the server reads actualDeliverDateEnd. */
interface EndMode {
  /** Added to the end we want before sending it (the 2026-10 build adds 24 h itself). */
  shiftMs: number
  /** The server keeps orders at exactly the end time. */
  inclusive: boolean
}

interface Ctx {
  server: string
  /** "/api/wes/warehouse/<id>" */
  wes: string
  end: EndMode
}

const endModes = new Map<string, { mode: EndMode; at: number }>()

async function countRaw(server: string, wes: string, begin: string, end: string): Promise<number> {
  const r = await call<{ totalCount?: unknown }>(server, `${wes}/picking-order/list`, {
    pageNum: 1,
    pageSize: 1,
    query: { actualDeliverDateBegin: begin, actualDeliverDateEnd: end }
  })
  if (typeof r.totalCount !== 'number') {
    throw new Error('Central Control picking-order/list answered without a totalCount')
  }
  return r.totalCount
}

/** Orders completed (delivered) from `fromMs` up to just before `toMs`, or up to now. */
function delivered(ctx: Ctx, fromMs: number, toMs?: number): Promise<number> {
  const end =
    toMs === undefined ? '' : stamp(toMs + ctx.end.shiftMs - (ctx.end.inclusive ? 1000 : 0))
  return countRaw(ctx.server, ctx.wes, stamp(fromMs), end)
}

/**
 * Works out how the server reads the end of a range, on a delivered order at time T: if it adds
 * 24 h, [T, T − 24 h + 1 s] still holds that order; if it reads the end as given, that range is
 * empty. Then [T, T (+ shift)] tells whether the end itself is kept.
 */
async function detectEnd(server: string, wes: string, now: number): Promise<EndMode> {
  const key = `${server}${wes}`
  const known = endModes.get(key)
  if (known && now - known.at < END_MODE_TTL_MS) return known.mode
  const sample = await call<{ data?: unknown }>(server, `${wes}/picking-order/list`, {
    pageNum: 1,
    pageSize: 1,
    query: { actualDeliverDateBegin: stamp(now - HISTORY_DAYS * DAY_MS), actualDeliverDateEnd: '' }
  })
  const first = Array.isArray(sample.data) && isRec(sample.data[0]) ? sample.data[0] : null
  const t =
    typeof first?.actualDeliverDate === 'string' ? parseStamp(first.actualDeliverDate) : null
  // Nothing delivered yet, so every count is 0 whatever the server does; check again next time.
  if (t === null) return { shiftMs: -DAY_MS, inclusive: false }
  const shiftMs =
    (await countRaw(server, wes, stamp(t), stamp(t - DAY_MS + 1000))) > 0 ? -DAY_MS : 0
  const inclusive = (await countRaw(server, wes, stamp(t), stamp(t + shiftMs))) > 0
  const mode = { shiftMs, inclusive }
  endModes.set(key, { mode, at: now })
  return mode
}

/** Runs the jobs CONCURRENCY at a time; the first failure stops the rest and is thrown. */
async function pool(jobs: (() => Promise<void>)[]): Promise<void> {
  let next = 0
  let failed = false
  const worker = async (): Promise<void> => {
    while (!failed && next < jobs.length) {
      const job = jobs[next++]
      try {
        await job()
      } catch (e) {
        failed = true
        throw e
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker))
}

// ---------------------------------------------------------------- history cache

interface CentralDay {
  /** Completed orders that day (so far, for today). */
  total: number
  /** Completed orders per hour, once fetched. */
  h?: number[]
  /** Leading hours that are over and settled; 24 = the whole day, `total` included. */
  final: number
}

interface CentralCache {
  server: string
  warehouse: string
  /** First day with a completed order ('' = not known yet). */
  firstDay: string
  days: Record<string, CentralDay>
}

/** Leading hours of `day` that are over and settled at `now`. */
function settledHours(day: string, now: number): number {
  let f = 0
  while (f < 24 && hourStart(day, f + 1) + SETTLE_MS <= now) f++
  return f
}

/** Latest day whose "since" count still equals all completed orders since `fromDay`. */
async function findFirstDay(
  ctx: Ctx,
  fromDay: string,
  today: string,
  now: number
): Promise<string> {
  const total = await delivered(ctx, hourStart(fromDay, 0), now)
  if (total === 0) return ''
  let lo = 0 // delivered(since day lo) === total
  let hi = Math.round((hourStart(today, 0) - hourStart(fromDay, 0)) / DAY_MS) + 1 // !== total
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if ((await delivered(ctx, hourStart(addDays(fromDay, mid), 0), now)) === total) lo = mid
    else hi = mid
  }
  return addDays(fromDay, lo)
}

interface HourFetch {
  jobs: (() => Promise<void>)[]
  /** Puts the fetched hours into the day once every job is done. */
  commit: () => void
}

/** Requests for hours `fromHour`…`lastHour` of a day. */
function hourFetch(
  ctx: Ctx,
  dayKey: string,
  day: CentralDay,
  fromHour: number,
  lastHour: number,
  now: number
): HourFetch {
  const h = [...(day.h ?? Array<number>(24).fill(0))]
  const jobs: (() => Promise<void>)[] = []
  for (let hr = fromHour; hr <= lastHour; hr++) {
    jobs.push(async () => {
      h[hr] = await delivered(ctx, hourStart(dayKey, hr), hourStart(dayKey, hr + 1))
    })
  }
  return {
    jobs,
    commit: () => {
      day.h = h
      day.total = h.reduce((a, v) => a + v, 0)
      day.final = settledHours(dayKey, now)
    }
  }
}

async function runFetches(fetches: HourFetch[]): Promise<void> {
  await pool(fetches.flatMap((f) => f.jobs))
  for (const f of fetches) f.commit()
}

async function openWork(server: string, wes: string): Promise<PicksWork> {
  try {
    const r = await call<{ data?: unknown }>(server, `${wes}/picking-order/query/state/quantity`)
    const by: Record<string, number> = {}
    for (const x of Array.isArray(r.data) ? r.data : []) {
      if (isRec(x) && typeof x.first === 'string' && typeof x.second === 'number') {
        by[x.first] = x.second
      }
    }
    const n = (...states: string[]): number => states.reduce((a, s) => a + (by[s] ?? 0), 0)
    const waiting = n('WAITING_WORKING')
    const working = n('WORKING')
    // Picked, not delivered yet: they count as completed once delivered.
    const complete = n('PICKING_COMPLETE', 'WAITING_SUBMIT', 'WAITING_DELIVER')
    const open = waiting + working + complete
    return {
      ok: true,
      rows: [
        {
          cat: 'orders',
          orders: open,
          open_orders: open,
          waiting,
          working,
          complete,
          short: n('SHORT_PICKING'),
          rollback: 0
        }
      ]
    }
  } catch {
    return { ok: false, rows: [] }
  }
}

/**
 * Completed orders per day and hour from Central Control at `serverInput`, as Quicktron Picks data.
 * `historyFile` keeps the counts of hours that are over between calls.
 */
export async function fetchCentralPicks(
  serverInput: string,
  historyFile: string
): Promise<PicksData> {
  const server = normalizeCentralServer(serverInput)
  const nowDate = new Date()
  const now = nowDate.getTime()
  const today = ymd(nowDate)

  const warehouse = await warehouseOf(server)
  const wes = `/api/wes/warehouse/${encodeURIComponent(warehouse)}`
  const ctx: Ctx = { server, wes, end: await detectEnd(server, wes, now) }

  let cache = await readJson<CentralCache | null>(historyFile, null)
  if (!cache || cache.server !== server || cache.warehouse !== warehouse || !isRec(cache.days)) {
    cache = { server, warehouse, firstDay: '', days: {} }
  }
  if (!cache.firstDay) {
    cache.firstDay = await findFirstDay(ctx, addDays(today, -HISTORY_DAYS), today, now)
  }

  const days: string[] = []
  for (let d = cache.firstDay || today; d <= today; d = addDays(d, 1)) days.push(d)
  const dayOf = (d: string): CentralDay => (cache.days[d] ??= { total: 0, final: 0 })

  // 1. Today, and past days whose hours were being counted (yesterday right after midnight).
  const live = days.filter((d) => d < today && cache.days[d]?.h && cache.days[d].final < 24)
  await runFetches([
    ...live.map((d) => hourFetch(ctx, d, dayOf(d), dayOf(d).final, 23, now)),
    hourFetch(ctx, today, dayOf(today), dayOf(today).final, nowDate.getHours(), now)
  ])

  // 2. Totals of past days not settled yet.
  const open = days.filter(
    (d) => d < today && !cache.days[d]?.h && (cache.days[d]?.final ?? 0) < 24
  )
  const totals = new Map<string, number>()
  await pool(
    open.map((d) => async () => {
      totals.set(d, await delivered(ctx, hourStart(d, 0), hourStart(d, 24)))
    })
  )
  for (const [d, total] of totals) {
    const day = dayOf(d)
    day.total = total
    day.final = settledHours(d, now) === 24 ? 24 : 0
    if (day.final === 24 && total === 0) day.h = Array<number>(24).fill(0)
  }
  await writeJson(historyFile, cache)

  // 3. Hourly counts of settled past days, newest first, while this call is within its time budget;
  //    later refreshes continue.
  const backfill = days
    .filter((d) => d < today && !cache.days[d]?.h && cache.days[d]?.final === 24)
    .reverse()
  try {
    for (let i = 0; i < backfill.length && Date.now() - now < BACKFILL_BUDGET_MS;) {
      const batch = backfill.slice(i, (i += BACKFILL_BATCH_DAYS))
      await runFetches(batch.map((d) => hourFetch(ctx, d, dayOf(d), 0, 23, now)))
      await writeJson(historyFile, cache)
    }
  } catch {
    // Not needed for today's numbers; the next refresh tries again.
  }

  const work = await openWork(server, wes)
  const h = nowDate.getHours()
  return {
    today,
    now_hour: Math.round((h + nowDate.getMinutes() / 60 + nowDate.getSeconds() / 3600) * 1e4) / 1e4,
    generated: generatedText(nowDate),
    generated_iso: `${today}T${p2(h)}:${p2(nowDate.getMinutes())}:${p2(nowDate.getSeconds())}`,
    reload_minutes: 1,
    stale_minutes: 7,
    season: '',
    avg_days: 30,
    inv: { ok: false, rows: 0, shelf: 0, bin: 0, shelf_only: 0, bin_only: 0, both: 0 },
    daily: days.map((d): [string, number] => [d, cache.days[d]?.total ?? 0]),
    hourly: Object.fromEntries(
      days.flatMap((d) => (cache.days[d]?.h ? [[d, cache.days[d].h as number[]]] : []))
    ),
    qt: {},
    work,
    count_src: { src: 'central' }
  }
}

/** Checks a Central Control address: today's completed orders and the open work. */
export async function testCentral(input: string): Promise<PicksTestResult> {
  const server = normalizeCentralServer(input)
  if (!server) {
    return { ok: false, message: 'Enter the Central Control address (e.g. http://10.0.2.253)' }
  }
  try {
    const warehouse = await warehouseOf(server)
    const wes = `/api/wes/warehouse/${encodeURIComponent(warehouse)}`
    const today = await countRaw(server, wes, stamp(hourStart(ymd(new Date()), 0)), '')
    const work = await openWork(server, wes)
    const r = work.rows[0]
    const open = work.ok && r ? `, ${fmtN(r.waiting + r.working)} waiting or being picked` : ''
    return {
      ok: true,
      message: `Connected to Central Control at ${server} (warehouse ${warehouse}) — ${fmtN(today)} orders completed today${open}.`
    }
  } catch (e) {
    return { ok: false, message: errMsg(e) }
  }
}
