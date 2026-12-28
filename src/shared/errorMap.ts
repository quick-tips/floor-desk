// The error map: where on a site's floor its robots' errors happened, and which spots have the most.
//
// VOS gives each error the robot's position when it started (mm, on the same grid as the floor map).
// Robots stop at map points, so most errors lie within a few mm of one: they are counted there
// (locate). Places closer together than the spot size then make one spot, starting from where most
// errors are (findSpots), so one bad patch of floor shows as one spot and not as a row of them.

import type { MapPoint, PathMap } from "./pathMap";

/** Farther than this from every point and road, an error is not on this map. */
export const OFF_MAP_MM = 3000
/** This close to a map point, an error is counted at it. */
const AT_POINT_MM = 500
/** Errors between points are counted in squares of this size. */
const SQUARE_MM = 100
/** Size of the squares MapIndex looks points and roads up by. */
const CELL_MM = 1000
/** Straight pieces a curved road is measured by. */
const CURVE_PIECES = 8

const cellOf = (v: number): number => Math.floor(v / CELL_MM)
const cellKey = (cx: number, cy: number): string => `${cx},${cy}`

/** Looks up what is near a position on a map. */
export interface MapIndex {
  map: PathMap
  /** The nearest point (an index into map.points) within OFF_MAP_MM, and how far it is in mm. */
  point: (x: number, y: number) => { point: number; mm: number } | null
  /** The nearest road (an index into map.lines) within OFF_MAP_MM, and how far it is in mm. */
  road: (x: number, y: number) => { line: number; mm: number } | null
}

/** A straight piece of a road: [x1, y1, x2, y2, index into map.lines]. */
type Piece = [number, number, number, number, number]

/** How far (mm) a position is from a straight piece of road. */
function toPiece(x: number, y: number, [x1, y1, x2, y2]: Piece): number {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = dx * dx + dy * dy
  const at = len ? Math.min(1, Math.max(0, ((x - x1) * dx + (y - y1) * dy) / len)) : 0
  return Math.hypot(x - x1 - at * dx, y - y1 - at * dy)
}

/** A point of a curved road, `at` from 0 (its start) to 1. */
function onCurve(
  a: MapPoint,
  b: MapPoint,
  [x1, y1, x2, y2]: [number, number, number, number],
  at: number
): [number, number] {
  const s = 1 - at
  const [ka, k1, k2, kb] = [s ** 3, 3 * s * s * at, 3 * s * at * at, at ** 3]
  return [ka * a.x + k1 * x1 + k2 * x2 + kb * b.x, ka * a.y + k1 * y1 + k2 * y2 + kb * b.y]
}

/** The straight pieces of every road of a map. */
function piecesOf(map: PathMap): Piece[] {
  const out: Piece[] = []
  map.lines.forEach((l, i) => {
    const a = map.points[l.a]
    const b = map.points[l.b]
    if (!l.curve) {
      out.push([a.x, a.y, b.x, b.y, i])
      return
    }
    let from: [number, number] = [a.x, a.y]
    for (let n = 1; n <= CURVE_PIECES; n++) {
      const to = onCurve(a, b, l.curve, n / CURVE_PIECES)
      out.push([...from, ...to, i])
      from = to
    }
  })
  return out
}

export function indexMap(map: PathMap): MapIndex {
  const points = new Map<string, number[]>()
  map.points.forEach((p, i) => {
    const k = cellKey(cellOf(p.x), cellOf(p.y))
    const cell = points.get(k)
    if (cell) cell.push(i)
    else points.set(k, [i])
  })
  // each piece of road is listed in every cell it crosses
  const pieces = new Map<string, Piece[]>()
  for (const p of piecesOf(map)) {
    const [x1, y1, x2, y2] = p
    for (let cx = cellOf(Math.min(x1, x2)); cx <= cellOf(Math.max(x1, x2)); cx++) {
      for (let cy = cellOf(Math.min(y1, y2)); cy <= cellOf(Math.max(y1, y2)); cy++) {
        if (toPiece((cx + 0.5) * CELL_MM, (cy + 0.5) * CELL_MM, p) > CELL_MM * 0.71) continue
        const k = cellKey(cx, cy)
        const cell = pieces.get(k)
        if (cell) cell.push(p)
        else pieces.set(k, [p])
      }
    }
  }

  /** The nearest of the items listed in the cells around a position, ring by ring outward. */
  const nearest = <T>(
    cells: Map<string, T[]>,
    x: number,
    y: number,
    distance: (item: T) => number
  ): { item: T; mm: number } | null => {
    const cx = cellOf(x)
    const cy = cellOf(y)
    const found: { item: T; mm: number }[] = []
    let best = Infinity
    for (let ring = 0; ring <= Math.ceil(OFF_MAP_MM / CELL_MM); ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue
          for (const item of cells.get(cellKey(cx + i, cy + j)) ?? []) {
            const mm = distance(item)
            if (mm > OFF_MAP_MM || mm >= best) continue
            best = mm
            found[0] = { item, mm }
          }
        }
      }
      // whatever the next rings hold is at least this many cells away
      if (best <= ring * CELL_MM) break
    }
    return found[0] ?? null
  }

  return {
    map,
    point: (x, y) => {
      const n = nearest(points, x, y, (i) => Math.hypot(map.points[i].x - x, map.points[i].y - y))
      return n && { point: n.item, mm: n.mm }
    },
    road: (x, y) => {
      const n = nearest(pieces, x, y, (p) => toPiece(x, y, p))
      return n && { line: n.item[4], mm: n.mm }
    }
  }
}

/** A place on the floor errors are counted at. */
export interface Place {
  /** The same for every error counted here. */
  key: string
  /** mm: the map point's position, or the middle of the square. */
  x: number
  y: number
  /** The map point it is, or the nearest one within OFF_MAP_MM (an index); -1 without one. */
  point: number
  /** mm from that point: 0 when the errors are counted at the point itself. */
  fromPoint: number
  /** mm from the error's own position to the nearest road or point; null without a map. */
  offRoad: number | null
}

/** An error's position: VOS sends it as text, and 0,0 from a robot that doesn't know where it is. */
export function positionOf(e: { x?: string; y?: string }): { x: number; y: number } | null {
  if (!e.x?.trim() || !e.y?.trim()) return null
  const x = Number(e.x)
  const y = Number(e.y)
  if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return null
  return { x, y }
}

/**
 * Where an error at a position is counted: at its map point, when the robot was at one, else in a
 * small square around it. Null when the position is off the map. Without a map (`index` null),
 * always in squares.
 */
export function locate(index: MapIndex | null, x: number, y: number): Place | null {
  const near = index?.point(x, y) ?? null
  const road = index?.road(x, y) ?? null
  if (index && !near && !road) return null
  const offRoad = index ? Math.min(near?.mm ?? Infinity, road?.mm ?? Infinity) : null
  if (index && near && near.mm <= AT_POINT_MM) {
    const p = index.map.points[near.point]
    return { key: `p${p.code}`, x: p.x, y: p.y, point: near.point, fromPoint: 0, offRoad }
  }
  const sx = Math.round(x / SQUARE_MM)
  const sy = Math.round(y / SQUARE_MM)
  return {
    key: `${sx},${sy}`,
    x: sx * SQUARE_MM,
    y: sy * SQUARE_MM,
    point: near?.point ?? -1,
    fromPoint: near ? Math.round(near.mm) : 0,
    offRoad
  }
}

/** The errors of places close together. */
export interface Spot<E> {
  /** Its worst place's key. */
  key: string
  /** mm: the middle of its errors. */
  x: number
  y: number
  /** Its places, the one with the most errors first. */
  places: { place: Place; count: number }[]
  /** Newest first. */
  errors: E[]
}

/**
 * Groups errors into spots, the ones with the most errors first. A spot is centered on the place
 * with the most errors within `radius` mm around it, and takes all of those; the next spot is found
 * the same way among the errors left. Radius 0 keeps every place a spot of its own.
 */
export function findSpots<E extends { at: number; place: Place }>(
  errors: E[],
  radius: number
): Spot<E>[] {
  const byKey = new Map<string, { place: Place; errors: E[] }>()
  for (const e of errors) {
    const s = byKey.get(e.place.key)
    if (s) s.errors.push(e)
    else byKey.set(e.place.key, { place: e.place, errors: [e] })
  }
  // the same errors always make the same spots, whatever order they came in
  const sites = [...byKey.values()].sort(
    (a, b) => b.errors.length - a.errors.length || (a.place.key < b.place.key ? -1 : 1)
  )

  // the sites within the radius of each one (itself included), found through a grid of that size
  const cell = Math.max(radius, 1)
  const grid = new Map<string, number[]>()
  sites.forEach(({ place }, i) => {
    const k = cellKey(Math.floor(place.x / cell), Math.floor(place.y / cell))
    const g = grid.get(k)
    if (g) g.push(i)
    else grid.set(k, [i])
  })
  const around = sites.map(({ place }, i) => {
    if (!radius) return [i]
    const cx = Math.floor(place.x / cell)
    const cy = Math.floor(place.y / cell)
    const out: number[] = []
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(cellKey(cx + dx, cy + dy)) ?? []) {
          const q = sites[j].place
          if (Math.hypot(q.x - place.x, q.y - place.y) <= radius) out.push(j)
        }
      }
    }
    return out
  })
  const weight = around.map((js) => js.reduce((n, j) => n + sites[j].errors.length, 0))

  const taken = new Array<boolean>(sites.length).fill(false)
  const spots: Spot<E>[] = []
  for (let left = sites.length; left > 0;) {
    let center = -1
    for (let i = 0; i < sites.length; i++) {
      if (!taken[i] && (center < 0 || weight[i] > weight[center])) center = i
    }
    const mine = around[center].filter((j) => !taken[j])
    for (const j of mine) {
      taken[j] = true
      for (const k of around[j]) weight[k] -= sites[j].errors.length
    }
    left -= mine.length
    mine.sort((a, b) => a - b) // sites are in order of their count
    const all = mine.flatMap((j) => sites[j].errors)
    const mean = (v: (p: Place) => number): number =>
      mine.reduce((n, j) => n + v(sites[j].place) * sites[j].errors.length, 0) / all.length
    spots.push({
      key: sites[mine[0]].place.key,
      x: mean((p) => p.x),
      y: mean((p) => p.y),
      places: mine.map((j) => ({ place: sites[j].place, count: sites[j].errors.length })),
      errors: all.sort((a, b) => b.at - a.at)
    })
  }
  return spots.sort((a, b) => b.errors.length - a.errors.length || b.errors[0].at - a.errors[0].at)
}

/**
 * Whether errors seem to come from another floor's map than this one: robots drive on their map's
 * roads, so on the right one half of their errors are within a few cm of a road. Null when there
 * are too few errors to tell.
 */
export function seemsOtherMap(places: Pick<Place, 'offRoad'>[]): boolean | null {
  const mm = places
    .map((p) => p.offRoad)
    .filter((d): d is number => d !== null)
    .sort((a, b) => a - b)
  return mm.length < 20 ? null : mm[mm.length >> 1] > 60
}
