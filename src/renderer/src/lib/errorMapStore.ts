// What the error map has read and how it was left, by location. Kept at module level: opening a
// robot's timeline from the map and coming back finds the same errors, filters and view, and a read
// under way goes on meanwhile.

import type { FloorMap, VosErrorMap } from '../../../shared/types'
import { ipcError } from './format'
import { api } from './hooks'
import { ALL_ROBOTS, type RobotPick } from './robotFilter'
import { storeOf, useStored } from './store'
import { HOUR } from './window'

interface ErrorsState {
  data: VosErrorMap | null
  /** The window being read (epoch ms), and how many of its robots are done. */
  reading: { from: number; to: number; done: number; all: number } | null
  /** Why the last read failed. */
  error: string
}

interface FloorState {
  /** Undefined until it is known whether one is kept. */
  floor: FloorMap | null | undefined
  reading: boolean
  error: string
}

/** The part of the floor on screen: the middle (mm) and the scale (px per mm). */
export interface MapView {
  x: number
  y: number
  scale: number
}

/** How the page was left. */
export interface ErrorMapPrefs {
  span: number
  /** End of the window (wall-clock ms); null: the present. */
  end: number | null
  pick: RobotPick
  /** Error codes to show; none = all. */
  codes: string[]
  /** Errors within this many mm make one spot (see findSpots). */
  radius: number
  /** Key of the place the open spot is at (Place.key). */
  selected: string | null
}

const errors = storeOf<ErrorsState>({ data: null, reading: null, error: '' })
const floors = storeOf<FloorState>({ floor: undefined, reading: false, error: '' })
const prefs = storeOf<ErrorMapPrefs>({
  span: 30 * 24 * HOUR,
  end: null,
  pick: ALL_ROBOTS,
  codes: [],
  radius: 1000,
  selected: null
})

/** The part of the floor last on screen, by location; none = the whole floor. */
export const mapViews = new Map<string, MapView>()

export const useErrorMapPrefs = (locationId: string): ErrorMapPrefs => useStored(prefs, locationId)
export const setErrorMapPrefs = prefs.patch
export const useMapErrors = (locationId: string): ErrorsState => useStored(errors, locationId)
export const useFloorMap = (locationId: string): FloorState => useStored(floors, locationId)

/** The VOS server each location's errors and floor map come from (see sameServer). */
const servers = new Map<string, string>()

// ---------------------------------------------------------------- errors

/** Errors read this long ago still count as reaching the present. */
const FRESH_MS = 5 * 60e3

/** The latest read of each location: an older one's answer is dropped. */
const reads = new Map<string, symbol>()

api.on('vos:errorMapProgress', (id, done, all) => {
  const { reading } = errors.get(id as string)
  if (reading) {
    errors.patch(id as string, {
      reading: { ...reading, done: done as number, all: all as number }
    })
  }
})

/** Reads the errors that started in a window (epoch ms); the ones on screen stay until they are in. */
export function readErrors(locationId: string, from: number, to: number, fresh = false): void {
  const mine = Symbol(locationId)
  reads.set(locationId, mine)
  errors.patch(locationId, { reading: { from, to, done: 0, all: 0 }, error: '' })
  const finish = (patch: Partial<ErrorsState>): void => {
    if (reads.get(locationId) === mine) errors.patch(locationId, { ...patch, reading: null })
  }
  api
    .vosErrorMap({ locationId, from, to, fresh })
    .then((data) => finish(data ? { data } : {}))
    .catch((e) => finish({ error: ipcError(e) }))
}

/** Reads a window's errors unless they are there already, in a longer window, or on their way. */
export function needErrors(locationId: string, from: number, to: number): void {
  const { data, reading } = errors.get(locationId)
  const covers = (w: { from: number; to: number } | null): boolean =>
    !!w && from >= w.from && to <= w.to + FRESH_MS
  if (!covers(data) && !covers(reading)) readErrors(locationId, from, to)
}

// ---------------------------------------------------------------- floor map

/** A kept floor map is read from a robot again after this long: floors change now and then. */
const FLOOR_MAX_AGE_MS = 24 * HOUR

/**
 * Reads the floor map from a robot (see api.vosReadFloorMap for `ip`); the one on screen stays until
 * it is in.
 */
export async function readFloorMap(locationId: string, ip?: string): Promise<void> {
  if (floors.get(locationId).reading) return
  const server = servers.get(locationId)
  floors.patch(locationId, { reading: true, error: '' })
  const patch = await api.vosReadFloorMap(locationId, ip).then(
    (floor) => ({ floor }),
    (e) => ({ error: ipcError(e) })
  )
  if (servers.get(locationId) === server) floors.patch(locationId, { ...patch, reading: false })
}

/** The kept floor map at once, then a newer one from a robot when there is none or it is old. */
export async function needFloorMap(locationId: string): Promise<void> {
  const { floor, reading } = floors.get(locationId)
  if (floor || reading) return
  const kept = await api.vosFloorMap(locationId).catch(() => null)
  floors.patch(locationId, { floor: kept })
  if (!kept || Date.now() - kept.readAt > FLOOR_MAX_AGE_MS) await readFloorMap(locationId)
}

// ---------------------------------------------------------------- another server

/** Forgets what was read of a location when its VOS server has changed since: it is another site. */
export function sameServer(locationId: string, server: string): void {
  const last = servers.get(locationId)
  servers.set(locationId, server)
  if (last === undefined || last === server) return
  reads.delete(locationId)
  mapViews.delete(locationId)
  errors.patch(locationId, { data: null, reading: null, error: '' })
  floors.patch(locationId, { floor: undefined, reading: false, error: '' })
  prefs.patch(locationId, { pick: ALL_ROBOTS, codes: [], selected: null })
}
