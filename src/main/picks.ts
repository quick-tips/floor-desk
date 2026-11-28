// Client for the Quicktron Picks dashboard server (e.g. http://192.168.54.148:7001):
//   GET  /data.json?t=<ms>   -> PicksData JSON (falls back to parsing `let DATA = ...` from GET /)
// A location can read Quicktron Central Control instead (./central.ts), which gives the same shape.

import { promises as fsp } from 'fs'
import { join } from 'path'
import type { PicksData, PicksResult, PicksSource, PicksTestResult } from '../shared/types'
import { fetchCentralPicks, normalizeCentralServer, testCentral } from './central'
import { DEFAULT_LOCATION_ID, getSettings, resolveLocation } from './settings'
import { nowIso, paths, readJson, writeJson } from './util'

const TIMEOUT_MS = 15000

const legacyCacheFile = (): string => join(paths.data, 'picks-cache.json')
const safeId = (locationId: string): string =>
  locationId.replace(/[^a-z0-9_-]/gi, '_') || DEFAULT_LOCATION_ID
function cacheFile(locationId: string): string {
  return join(paths.data, 'picks-cache', `${safeId(locationId)}.json`)
}
/** Central Control counts of the hours that are over (see ./central.ts). */
function centralHistoryFile(locationId: string): string {
  return join(paths.data, 'picks-cache', `${safeId(locationId)}.central.json`)
}

export async function deleteCache(locationId: string): Promise<void> {
  await fsp.rm(cacheFile(locationId), { force: true })
  await fsp.rm(centralHistoryFile(locationId), { force: true })
}

interface CachedPicks {
  server: string
  fetchedAt: string
  data: PicksData
}

const isRec = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Normalizes a server address like "192.168.54.148:7001" or "http://192.168.54.148:7001/#floor". */
export function normalizePicksServer(raw: string): string {
  let s = raw.trim()
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  try {
    const u = new URL(s)
    const cleanPath = u.pathname.replace(/\/data\.json$/i, '').replace(/\/+$/, '')
    return `${u.protocol}//${u.host}${cleanPath}`
  } catch {
    return s
      .replace(/#.*$/, '')
      .replace(/\?.*$/, '')
      .replace(/\/data\.json$/i, '')
      .replace(/\/+$/, '')
  }
}

function isPicksData(v: unknown): v is PicksData {
  return (
    isRec(v) &&
    typeof v.today === 'string' &&
    typeof v.now_hour === 'number' &&
    Array.isArray(v.daily) &&
    isRec(v.hourly) &&
    isRec(v.inv)
  )
}

function extractEmbeddedData(html: string): PicksData {
  const m = /(?:let|const|var)\s+DATA\s*=\s*(\{[\s\S]*?\});\s*\r?\n/.exec(html)
  if (!m) throw new Error('Server answered with HTML that holds no Quicktron Picks DATA payload')
  const parsed: unknown = JSON.parse(m[1])
  if (!isPicksData(parsed)) throw new Error('Unexpected Quicktron Picks DATA payload shape')
  return parsed
}

async function fetchPicksData(server: string): Promise<PicksData> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let res: Response
  try {
    res = await fetch(`${server}/data.json?t=${Date.now()}`, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal
    })
  } catch (e) {
    const timedOut = signal.aborted || (e instanceof Error && e.name === 'TimeoutError')
    throw new Error(
      `Can't reach Quicktron Picks at ${server}: ${timedOut ? `no answer in ${TIMEOUT_MS / 1000} s` : errMsg(e)}. Are you on the site network?`,
      { cause: e }
    )
  }

  if (res.status === 404) {
    const htmlRes = await fetch(`${server}/`, {
      headers: { 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    if (!htmlRes.ok) throw new Error(`Quicktron Picks answered HTTP ${htmlRes.status}`)
    return extractEmbeddedData(await htmlRes.text())
  }

  if (!res.ok) throw new Error(`Quicktron Picks /data.json answered HTTP ${res.status}`)
  const text = await res.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return extractEmbeddedData(text)
  }
  if (!isPicksData(parsed))
    throw new Error('Quicktron Picks /data.json returned an unexpected JSON shape')
  return parsed
}

/** Calls running per location, so overlapping refreshes share one Central Control read. */
const running = new Map<string, Promise<PicksResult>>()

export function getPicks(locationId?: string): Promise<PicksResult> {
  const key = locationId ?? ''
  const prev = running.get(key)
  if (prev) return prev
  const p = loadPicks(locationId).finally(() => running.delete(key))
  running.set(key, p)
  return p
}

async function loadPicks(locationId?: string): Promise<PicksResult> {
  const s = await getSettings()
  const loc = resolveLocation(s, locationId)
  const source = loc.picksSource
  const server =
    source === 'central'
      ? normalizeCentralServer(loc.centralServer)
      : normalizePicksServer(loc.picksServer)
  if (!server) {
    return { configured: false, source, server: '', data: null, fetchedAt: null, cached: false }
  }
  // The location's days off win over whatever the source says.
  const withDaysOff = (data: PicksData): PicksData => ({ ...data, off_days: loc.picksDaysOff })
  const file = cacheFile(loc.id)
  try {
    const data =
      source === 'central'
        ? await fetchCentralPicks(server, centralHistoryFile(loc.id))
        : await fetchPicksData(server)
    const fetchedAt = nowIso()
    await writeJson(file, { server, fetchedAt, data } satisfies CachedPicks)
    return { configured: true, source, server, data: withDaysOff(data), fetchedAt, cached: false }
  } catch (e) {
    const error = errMsg(e)
    let cached = await readJson<CachedPicks | null>(file, null)
    if (!cached && loc.id === DEFAULT_LOCATION_ID) {
      cached = await readJson<CachedPicks | null>(legacyCacheFile(), null)
    }
    if (cached && cached.server === server && isPicksData(cached.data)) {
      return {
        configured: true,
        source,
        server,
        data: withDaysOff(cached.data),
        fetchedAt: cached.fetchedAt,
        cached: true,
        error
      }
    }
    return { configured: true, source, server, data: null, fetchedAt: null, cached: false, error }
  }
}

export async function testPicks(
  source: PicksSource,
  serverInput: string
): Promise<PicksTestResult> {
  if (source === 'central') return testCentral(serverInput)
  const server = normalizePicksServer(serverInput)
  if (!server) {
    return {
      ok: false,
      message: 'Enter the Quicktron Picks server URL (e.g. http://192.168.54.148:7001)'
    }
  }
  try {
    const data = await fetchPicksData(server)
    const hrs = data.hourly[data.today] ?? []
    const upTo = Math.floor(data.now_hour)
    const todayTotal = hrs.reduce((acc, v, h) => acc + (h <= upTo ? v || 0 : 0), 0)
    return {
      ok: true,
      message: `Connected to ${server} — ${todayTotal.toLocaleString('en-US')} picks today (${data.generated}).`
    }
  } catch (e) {
    return { ok: false, message: errMsg(e) }
  }
}
