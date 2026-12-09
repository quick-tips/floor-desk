// WES reports: two fixed, read-only queries on a location's WES MySQL database (Quicktron WES's
// evo_wes_picking and evo_station schemas), each over whole days from `from` to `to`:
//   daily     picking orders done and pieces picked, per day
//   stations  per station and day: orders, lines and pieces picked, station entries, M5 handling
//             time, operators' logged-in hours, and lines and pieces per entry
// The SQL lives here; the renderer sends only the location, the report and the dates. Days are cut
// by the database's own clock (DATE() of its DATETIME columns), as the scripts they come from do.

import { promises as fsp } from 'fs'
import { join } from 'path'
import { safeStorage } from 'electron'
import { type Connection, createConnection, type RowDataPacket } from 'mysql2/promise'
import type {
  WesDailyRow,
  WesDbConnectionInput,
  WesDbStatus,
  WesDbTestResult,
  WesReport,
  WesReportQuery,
  WesReportResult,
  WesStationRow
} from '../shared/types'
import { getSettings, resolveLocation } from './settings'
import { nowIso, paths, readJson, writeJson } from './util'

const DEFAULT_PORT = 3306
const CONNECT_MS = 10_000
/** How long the database may work on a report before it is stopped (server side where it can). */
const QUERY_MS = 180_000

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

// ---------------------------------------------------------------- the reports' SQL

/** Params: from, to + 1 day. */
const DAILY_SQL = `
SELECT t1.finish_date AS stat_date, t1.order_cnt, t2.total_quantity
FROM (
  SELECT DATE(done_date) AS finish_date, COUNT(*) AS order_cnt
  FROM evo_wes_picking.picking_order
  WHERE done_date >= ? AND done_date < ?
  GROUP BY DATE(done_date)
) t1
LEFT JOIN (
  SELECT DATE(created_date) AS create_date, SUM(quantity) AS total_quantity
  FROM evo_wes_picking.picking_order_fulfill_detail
  WHERE created_date >= ? AND created_date < ?
  GROUP BY DATE(created_date)
) t2 ON t1.finish_date = t2.create_date
ORDER BY stat_date`

/** Params: from, to + 1 day, three times (picks, station entries, logins). */
const STATIONS_SQL = `
SELECT
  a.station_code, a.sum_date, a.completed_orders, a.completed_lines, a.completed_qty,
  b.entry_times, b.M5B_entry_times, b.m5_avg_sec, c.total_online_hour,
  a.completed_lines / b.entry_times AS line_hit_rate,
  a.completed_qty / b.entry_times AS piece_hit_rate
FROM (
  SELECT
    pofd.station_code AS station_code,
    DATE(pofd.created_date) AS sum_date,
    -- completed orders: distinct picking orders
    COUNT(DISTINCT po.id) AS completed_orders,
    -- lines can be fractional: a line may not be picked in full
    SUM(IFNULL(pod.fulfill_quantity, 0) / pod.quantity) AS completed_lines,
    -- pieces: the quantities actually picked
    SUM(pofd.quantity) AS completed_qty
  FROM evo_wes_picking.picking_order po
  INNER JOIN evo_wes_picking.picking_order_detail pod ON po.id = pod.picking_order_id
  INNER JOIN evo_wes_picking.picking_order_fulfill_detail pofd ON pod.id = pofd.picking_order_detail_id
  WHERE po.state = 'DONE'
    AND pofd.created_date >= ? AND pofd.created_date < ?
    AND pofd.station_code IS NOT NULL
  GROUP BY pofd.station_code, DATE(pofd.created_date)
) a
LEFT JOIN (
  SELECT
    se.station_code AS station_code,
    DATE(se.created_date) AS sum_date,
    COUNT(se.id) AS entry_times,
    COUNT(1) AS M5B_entry_times,
    ROUND(AVG(CASE WHEN se.agv_code LIKE 'M5%'
      THEN TIMESTAMPDIFF(SECOND, se.entry_time, wpj.last_updated_date) END), 2) AS m5_avg_sec
  FROM evo_station.station_entry se
  LEFT JOIN evo_wes_picking.w2p_picking_job wpj ON se.idempotent_id = wpj.job_id
  LEFT JOIN evo_wes_picking.picking_job pj ON se.idempotent_id = pj.job_id
  WHERE se.biz_type = 'PICKING_ONLINE_G2P'
    AND se.created_date >= ? AND se.created_date < ?
  GROUP BY se.station_code, DATE(se.created_date)
) b ON a.station_code = b.station_code AND a.sum_date = b.sum_date
LEFT JOIN (
  SELECT
    sl.station_code,
    DATE(sl.login_time) AS login_date,
    ROUND(SUM(TIMESTAMPDIFF(SECOND, sl.login_time, sl.logout_time)) / 3600, 2) AS total_online_hour
  FROM evo_station.station_login sl
  -- finished logins only
  WHERE sl.logout_time IS NOT NULL
    AND sl.login_time >= ? AND sl.login_time < ?
  GROUP BY sl.station_code, DATE(sl.login_time)
) c ON a.station_code = c.station_code AND a.sum_date = c.login_date
ORDER BY a.sum_date DESC, a.station_code ASC`

/** Every table the reports read, checked by Test connection. */
const TABLES = [
  'evo_wes_picking.picking_order',
  'evo_wes_picking.picking_order_detail',
  'evo_wes_picking.picking_order_fulfill_detail',
  'evo_wes_picking.w2p_picking_job',
  'evo_wes_picking.picking_job',
  'evo_station.station_entry',
  'evo_station.station_login'
]

// ---------------------------------------------------------------- password (encrypted per location)

const credFile = (): string => join(paths.data, 'wes-db-credentials.json')

async function readCredMap(): Promise<Record<string, string>> {
  const c = await readJson<{ passwords?: Record<string, unknown> } | null>(credFile(), null)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(c?.passwords ?? {})) {
    if (typeof v === 'string' && v) out[k] = v
  }
  return out
}

/** Saves a location's database password encrypted; '' forgets it. */
export async function setWesDbPassword(locationId: string, password: string): Promise<void> {
  if (!locationId) throw new Error('Save the location before setting its database password')
  const map = await readCredMap()
  if (!password) {
    delete map[locationId]
    if (Object.keys(map).length === 0) await fsp.rm(credFile(), { force: true })
    else await writeJson(credFile(), { passwords: map })
    return
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("This computer can't encrypt the password, so it was not saved")
  }
  map[locationId] = (await safeStorage.encryptStringAsync(password)).toString('base64')
  await writeJson(credFile(), { passwords: map })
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

export async function getWesDbStatus(locationId?: string): Promise<WesDbStatus> {
  const loc = resolveLocation(await getSettings(), locationId)
  return { configured: !!loc.wesDbServer.trim(), hasPassword: !!(await readPassword(loc.id)) }
}

// ---------------------------------------------------------------- connection

/** "10.0.2.253", "10.0.2.253:3307" or "mysql://host:port/…" → host and port. */
function parseServer(raw: string): { host: string; port: number } | null {
  const s = raw
    .trim()
    .replace(/^mysql:\/\//i, '')
    .replace(/\/.*$/, '')
  const m = /^\[?(.+?)\]?(?::(\d{1,5}))?$/.exec(s)
  if (!m) return null
  const port = m[2] ? Number(m[2]) : DEFAULT_PORT
  if (port < 1 || port > 65535) return null
  return { host: m[1], port }
}

interface Conn {
  server: string
  user: string
  password: string
}

/** What went wrong, in words that say what to check. */
function explain(e: unknown, c: Conn): Error {
  const code = (e as { code?: string })?.code ?? ''
  const where = c.server.trim()
  let msg: string
  switch (code) {
    case 'ECONNREFUSED':
      msg = `${where} refused the connection: is MySQL listening on that port?`
      break
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      msg = `Can't reach ${where}: no answer in ${CONNECT_MS / 1000} s. Are you on the site network?`
      break
    case 'ENOTFOUND':
      msg = `Can't find the host ${where}`
      break
    case 'ER_ACCESS_DENIED_ERROR':
      msg = `The database refused the login. Check the user and password in Locations. (${errMsg(e)})`
      break
    case 'ER_DBACCESS_DENIED_ERROR':
    case 'ER_TABLEACCESS_DENIED_ERROR':
    case 'ER_COLUMNACCESS_DENIED_ERROR':
      msg = `User ${c.user} may not read the WES tables: ${errMsg(e)}`
      break
    case 'ER_QUERY_TIMEOUT':
    case 'ER_STATEMENT_TIMEOUT':
    case 'PROTOCOL_SEQUENCE_TIMEOUT':
      msg = `The database took longer than ${QUERY_MS / 60_000} minutes and the query was stopped. Try fewer days.`
      break
    default:
      msg = errMsg(e)
  }
  return new Error(msg, { cause: e })
}

async function connect(c: Conn): Promise<Connection> {
  const addr = parseServer(c.server)
  if (!addr) throw new Error(`"${c.server.trim()}" is not a database address (host or host:port)`)
  if (!c.user.trim()) throw new Error('Enter the database user in Locations')
  let conn: Connection
  try {
    conn = await createConnection({
      host: addr.host,
      port: addr.port,
      user: c.user.trim(),
      password: c.password,
      connectTimeout: CONNECT_MS,
      // dates as the database writes them (YYYY-MM-DD), not turned into this computer's time
      dateStrings: true,
      decimalNumbers: true
    })
  } catch (e) {
    throw explain(e, c)
  }
  // Belt and braces, as the SQL only reads: a read-only session, and a time limit the server keeps
  // (MySQL 5.7.8+ or MariaDB 10.1+; a server that knows neither just ignores the line).
  for (const sql of [
    'SET SESSION TRANSACTION READ ONLY',
    `SET SESSION MAX_EXECUTION_TIME = ${QUERY_MS}`,
    `SET SESSION max_statement_time = ${QUERY_MS / 1000}`
  ]) {
    await conn.query(sql).catch(() => undefined)
  }
  return conn
}

async function close(conn: Connection): Promise<void> {
  try {
    await conn.end()
  } catch {
    conn.destroy()
  }
}

async function connOf(locationId?: string): Promise<{ conn: Conn; name: string; id: string }> {
  const loc = resolveLocation(await getSettings(), locationId)
  if (!loc.wesDbServer.trim()) {
    throw new Error(`${loc.name} has no WES database. Set it up in Locations.`)
  }
  return {
    id: loc.id,
    name: loc.name,
    conn: {
      server: loc.wesDbServer,
      user: loc.wesDbUser,
      password: (await readPassword(loc.id)) ?? ''
    }
  }
}

export async function testWesDb(input: WesDbConnectionInput): Promise<WesDbTestResult> {
  if (!input.server.trim()) {
    return { ok: false, message: 'Enter the database address (e.g. 10.0.2.253:3306)' }
  }
  const c: Conn = {
    server: input.server,
    user: input.user,
    password: input.password || ((await readPassword(input.locationId)) ?? '')
  }
  let conn: Connection
  try {
    conn = await connect(c)
  } catch (e) {
    return { ok: false, message: errMsg(e) }
  }
  try {
    const [info] = await conn.query<RowDataPacket[]>('SELECT VERSION() AS version, NOW() AS now')
    const unreadable: string[] = []
    let firstError = ''
    for (const t of TABLES) {
      try {
        await conn.query(`SELECT 1 FROM ${t} LIMIT 0`)
      } catch (e) {
        unreadable.push(t)
        firstError ||= explain(e, c).message
      }
    }
    const version = String(info[0]?.version ?? '')
    const now = String(info[0]?.now ?? '').slice(0, 16)
    if (unreadable.length) {
      return {
        ok: false,
        message: `Logged in (MySQL ${version}), but these tables can't be read: ${unreadable.join(', ')}. ${firstError}`
      }
    }
    return {
      ok: true,
      message: `Connected to MySQL ${version} as ${c.user.trim()}; the WES tables can be read. The database's clock says ${now}: days are cut by it.`
    }
  } catch (e) {
    return { ok: false, message: explain(e, c).message }
  } finally {
    await close(conn)
  }
}

// ---------------------------------------------------------------- reports

const isDay = (d: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d)

function nextDay(d: string): string {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + 1)
  return t.toISOString().slice(0, 10)
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

const day = (v: unknown): string => String(v ?? '').slice(0, 10)

async function query(conn: Connection, sql: string, params: string[]): Promise<RowDataPacket[]> {
  const [rows] = await conn.query<RowDataPacket[]>({ sql, timeout: QUERY_MS + 15_000 }, params)
  return rows
}

async function report(conn: Connection, q: WesReportQuery, end: string): Promise<WesReport> {
  if (q.kind === 'daily') {
    const rows = await query(conn, DAILY_SQL, [q.from, end, q.from, end])
    return {
      kind: 'daily',
      rows: rows.map((r): WesDailyRow => ({
        date: day(r.stat_date),
        orders: num(r.order_cnt) ?? 0,
        qty: num(r.total_quantity)
      }))
    }
  }
  const rows = await query(conn, STATIONS_SQL, [q.from, end, q.from, end, q.from, end])
  return {
    kind: 'stations',
    rows: rows.map((r): WesStationRow => ({
      date: day(r.sum_date),
      station: String(r.station_code ?? ''),
      orders: num(r.completed_orders) ?? 0,
      lines: num(r.completed_lines) ?? 0,
      qty: num(r.completed_qty) ?? 0,
      entries: num(r.entry_times),
      m5bEntries: num(r.M5B_entry_times),
      m5AvgSec: num(r.m5_avg_sec),
      onlineHours: num(r.total_online_hour),
      lineHitRate: num(r.line_hit_rate),
      pieceHitRate: num(r.piece_hit_rate)
    }))
  }
}

/** Reports being run, so asking again for the same one waits for it instead of querying twice. */
const running = new Map<string, Promise<WesReportResult>>()

export async function runWesReport(q: WesReportQuery): Promise<WesReportResult> {
  if (q.kind !== 'daily' && q.kind !== 'stations') throw new Error(`No such report: ${q.kind}`)
  if (!isDay(q.from) || !isDay(q.to)) throw new Error('Pick the first and last day')
  if (q.from > q.to) throw new Error('The first day is after the last day')
  const { conn: c, id } = await connOf(q.locationId)
  const key = `${id}|${q.kind}|${q.from}|${q.to}`
  const prev = running.get(key)
  if (prev) return prev
  const p = (async (): Promise<WesReportResult> => {
    const started = Date.now()
    const conn = await connect(c)
    try {
      const r = await report(conn, q, nextDay(q.to))
      return {
        ...r,
        locationId: id,
        from: q.from,
        to: q.to,
        ranAt: nowIso(),
        ms: Date.now() - started
      }
    } catch (e) {
      throw explain(e, c)
    } finally {
      await close(conn)
    }
  })().finally(() => running.delete(key))
  running.set(key, p)
  return p
}
