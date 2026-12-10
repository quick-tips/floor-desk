// Quicktron Picks for a location, counted from its Quicktron Central Control (./central.ts), with
// the last good read cached per location for when Central Control can't be reached.

import { promises as fsp } from 'fs'
import { join } from 'path'
import type { PicksData, PicksResult, PicksTestResult } from '../shared/types'
import { fetchCentralPicks, normalizeCentralServer, testCentral } from './central'
import { DEFAULT_LOCATION_ID, getSettings, resolveLocation } from './settings'
import { nowIso, paths, readJson, writeJson } from './util'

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

function isPicksData(v: unknown): v is PicksData {
  return (
    isRec(v) &&
    typeof v.today === 'string' &&
    typeof v.now_hour === 'number' &&
    Array.isArray(v.daily) &&
    isRec(v.hourly)
  )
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
  const server = normalizeCentralServer(loc.centralServer)
  if (!server) {
    return { configured: false, server: '', data: null, fetchedAt: null, cached: false }
  }
  // The location's days off win over whatever the source says.
  const withDaysOff = (data: PicksData): PicksData => ({ ...data, off_days: loc.picksDaysOff })
  const file = cacheFile(loc.id)
  try {
    const data = await fetchCentralPicks(server, centralHistoryFile(loc.id))
    const fetchedAt = nowIso()
    await writeJson(file, { server, fetchedAt, data } satisfies CachedPicks)
    return { configured: true, server, data: withDaysOff(data), fetchedAt, cached: false }
  } catch (e) {
    const error = errMsg(e)
    let cached = await readJson<CachedPicks | null>(file, null)
    if (!cached && loc.id === DEFAULT_LOCATION_ID) {
      cached = await readJson<CachedPicks | null>(legacyCacheFile(), null)
    }
    // A snapshot from another address (or from the old Picks dashboard server) is not this one's.
    if (cached && cached.server === server && isPicksData(cached.data)) {
      return {
        configured: true,
        server,
        data: withDaysOff(cached.data),
        fetchedAt: cached.fetchedAt,
        cached: true,
        error
      }
    }
    return { configured: true, server, data: null, fetchedAt: null, cached: false, error }
  }
}

/** Checks a Central Control address without saving it. */
export function testPicks(serverInput: string): Promise<PicksTestResult> {
  return testCentral(serverInput)
}
