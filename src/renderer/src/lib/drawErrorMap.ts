// Draws the error map on a canvas: the floor's roads and points in quiet grays, the spots on top in
// the app's orange (see spotScale). Positions are mm with y up; the view says what part is on screen.

import type { MapPoint, PathMap } from '../../../shared/pathMap'
import type { MapView } from './errorMapStore'
import type { SpotScale } from './spotScale'

const SURFACE = '#ffffff'
const INK = '#1d1d1f'
const ROAD = '#d3d6dd'
const ONE_WAY = '#c4c8d1'
const POINT = '#b3b9c4'
const PLACE = '#97a0af'
/** Chargers and workstations: the landmarks to find one's way by. */
export const LANDMARK = '#5b6575'
const POINT_LABEL = '#8a909c'

const MONO = "'SF Mono', ui-monospace, Menlo, 'Cascadia Mono', 'Cascadia Code', Consolas, monospace"
const SANS = "'Segoe UI', -apple-system, system-ui, sans-serif"

/** Point codes show from this scale on (px per mm): 1 m is 35 px. */
const LABELS_FROM = 0.035
/** From this scale on, the open spot shows each of its errors where it was. */
const DOTS_FROM = 0.06
/** Radius (px) of one of those. */
const DOT = 4.5
/** Spots named at any scale. */
const NAMED = 5

export interface SpotMark {
  key: string
  /** mm */
  x: number
  y: number
  count: number
  /** What is written beside it: its point's code. */
  label: string
}

export interface Scene {
  map: PathMap | null
  roads: Roads | null
  /** The spots, the worst first. */
  marks: SpotMark[]
  scale: SpotScale
  selected: string | null
  hovered: string | null
  open: OpenSpot | null
}

/** What the open spot shows close up, in mm. */
export interface OpenSpot {
  /** Where each of its errors was. */
  dots: { x: number; y: number }[]
  /** The points its errors are counted at, with what is written beside each. */
  places: { x: number; y: number; label: string; code: string }[]
  /** How far around its middle its errors lie. */
  reach: number
}

export interface Size {
  w: number
  h: number
}

/** A map's roads as canvas paths, in mm from `x`,`y`: small numbers, which canvas draws exactly. */
export interface Roads {
  x: number
  y: number
  twoWay: Path2D
  oneWay: Path2D
}

export function roadsOf(map: PathMap): Roads {
  const { minX, minY } = map.bounds
  const out = { x: minX, y: minY, twoWay: new Path2D(), oneWay: new Path2D() }
  for (const l of map.lines) {
    const a = map.points[l.a]
    const b = map.points[l.b]
    const path = l.oneWay ? out.oneWay : out.twoWay
    path.moveTo(a.x - minX, a.y - minY)
    if (l.curve) {
      const [x1, y1, x2, y2] = l.curve
      path.bezierCurveTo(x1 - minX, y1 - minY, x2 - minX, y2 - minY, b.x - minX, b.y - minY)
    } else path.lineTo(b.x - minX, b.y - minY)
  }
  return out
}

/** mm -> px on the canvas. */
export function toScreen(v: MapView, { w, h }: Size, x: number, y: number): [number, number] {
  return [(x - v.x) * v.scale + w / 2, (v.y - y) * v.scale + h / 2]
}

/** px on the canvas -> mm. */
export function toFloor(v: MapView, { w, h }: Size, px: number, py: number): [number, number] {
  return [v.x + (px - w / 2) / v.scale, v.y - (py - h / 2) / v.scale]
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

const isLandmark = (type: string): boolean => type === 'STATION_CHARGER' || type === 'WORK_STATION'

/** Half the size (px) a kind of point is drawn at. */
function sizeOf(type: string, scale: number): number {
  switch (type) {
    case 'STATION_CHARGER':
    case 'WORK_STATION':
      return clamp(230 * scale, 4, 10)
    case 'STORAGE':
    case 'CACHE_SLOT':
      return clamp(150 * scale, 1.75, 8)
    case 'FORBIDDEN':
      return clamp(90 * scale, 1.75, 5)
    default:
      return clamp(60 * scale, 1, 3.5)
  }
}

/** A lightning bolt around 0,0, for chargers: x,y pairs for a box from -1 to 1. */
const BOLT = [0.15, -0.68, -0.42, 0.12, -0.04, 0.12, -0.15, 0.68, 0.42, -0.12, 0.04, -0.12]

export function drawPoint(
  ctx: CanvasRenderingContext2D,
  type: string,
  x: number,
  y: number,
  r: number
): void {
  switch (type) {
    case 'STATION_CHARGER':
      ctx.fillStyle = LANDMARK
      ctx.beginPath()
      ctx.roundRect(x - r, y - r, 2 * r, 2 * r, r * 0.35)
      ctx.fill()
      ctx.fillStyle = SURFACE
      ctx.beginPath()
      for (let i = 0; i < BOLT.length; i += 2) ctx.lineTo(x + BOLT[i] * r, y + BOLT[i + 1] * r)
      ctx.fill()
      return
    case 'WORK_STATION':
      ctx.fillStyle = LANDMARK
      ctx.beginPath()
      ctx.roundRect(x - r, y - r, 2 * r, 2 * r, r * 0.35)
      ctx.fill()
      ctx.fillStyle = SURFACE
      ctx.fillRect(x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.8)
      return
    case 'STORAGE':
    case 'CACHE_SLOT':
      ctx.strokeStyle = PLACE
      ctx.lineWidth = 1
      ctx.strokeRect(x - r, y - r, 2 * r, 2 * r)
      return
    case 'FORBIDDEN':
      ctx.strokeStyle = PLACE
      ctx.lineWidth = 1.25
      ctx.beginPath()
      ctx.moveTo(x - r, y - r)
      ctx.lineTo(x + r, y + r)
      ctx.moveTo(x + r, y - r)
      ctx.lineTo(x - r, y + r)
      ctx.stroke()
      return
    default:
      ctx.fillStyle = POINT
      ctx.beginPath()
      ctx.arc(x, y, r, 0, 2 * Math.PI)
      ctx.fill()
  }
}

function drawRoads(
  ctx: CanvasRenderingContext2D,
  map: PathMap,
  roads: Roads,
  v: MapView,
  size: Size,
  dpr: number
): void {
  const [ox, oy] = toScreen(v, size, roads.x, roads.y)
  ctx.save()
  ctx.setTransform(dpr * v.scale, 0, 0, -dpr * v.scale, dpr * ox, dpr * oy)
  ctx.lineWidth = 1.25 / v.scale
  ctx.strokeStyle = ONE_WAY
  ctx.stroke(roads.oneWay)
  ctx.strokeStyle = ROAD
  ctx.stroke(roads.twoWay)
  ctx.restore()

  // which way one-way roads go, once they are long enough on screen to say
  ctx.strokeStyle = ONE_WAY
  ctx.lineWidth = 1.25
  ctx.beginPath()
  for (const l of map.lines) {
    if (!l.oneWay || l.curve) continue
    const a = map.points[l.a]
    const b = map.points[l.b]
    if (Math.hypot(b.x - a.x, b.y - a.y) * v.scale < 26) continue
    const [x, y] = toScreen(v, size, (a.x + b.x) / 2, (a.y + b.y) / 2)
    if (x < -10 || y < -10 || x > size.w + 10 || y > size.h + 10) continue
    const turn = Math.atan2(a.y - b.y, b.x - a.x)
    for (const side of [-1, 1]) {
      const tail = turn + Math.PI + side * 0.6
      ctx.moveTo(x + 2.5 * Math.cos(turn), y + 2.5 * Math.sin(turn))
      ctx.lineTo(
        x + 2.5 * Math.cos(turn) + 5 * Math.cos(tail),
        y + 2.5 * Math.sin(turn) + 5 * Math.sin(tail)
      )
    }
  }
  ctx.stroke()
}

/** Boxes already used on the canvas, so labels don't run over each other. */
class Room {
  private cells = new Map<string, [number, number, number, number][]>()

  free(x: number, y: number, w: number, h: number): boolean {
    return !this.keys(x, y, w, h).some((k) =>
      this.cells.get(k)?.some(([a, b, c, d]) => x < a + c && a < x + w && y < b + d && b < y + h)
    )
  }

  take(x: number, y: number, w: number, h: number): void {
    for (const k of this.keys(x, y, w, h)) {
      const cell = this.cells.get(k)
      if (cell) cell.push([x, y, w, h])
      else this.cells.set(k, [[x, y, w, h]])
    }
  }

  private keys(x: number, y: number, w: number, h: number): string[] {
    const out: string[] = []
    for (let i = Math.floor(x / 64); i <= Math.floor((x + w) / 64); i++) {
      for (let j = Math.floor(y / 64); j <= Math.floor((y + h) / 64); j++) out.push(`${i},${j}`)
    }
    return out
  }
}

interface Circle {
  x: number
  y: number
  r: number
}

/** What is on the canvas already: names, the spots and landmarks, and the circles with a number. */
interface Taken {
  names: Room
  marks: Room
  numbered: Circle[]
}

/**
 * A name off a circle's corner is less clearly the circle's than one level with it or centered over
 * or under it: other numbers have to be this much further away (px).
 */
const CORNER_MARGIN = 10

/**
 * Writes `text` beside a mark of radius `r`, in the first place with room; without one it is left
 * out. It may `cover` other marks, but not where it is nearer to another circle's number, which it
 * would be taken for the name of: only `anything` allows that, when there is no better place.
 * `corners`: only off the mark's corners, clear of the roads through a point, which mostly go
 * straight on.
 */
function writeBeside(
  ctx: CanvasRenderingContext2D,
  { names, marks, numbered }: Taken,
  text: string,
  x: number,
  y: number,
  r: number,
  { cover, corners = false }: { cover?: 'marks' | 'anything'; corners?: boolean } = {}
): void {
  const w = ctx.measureText(text).width
  const h = 11
  // points are drawn as squares and crosses too, spots as circles
  const [dx, dy] = corners ? [r + 2, r] : [r * Math.SQRT1_2 + 3, r * Math.SQRT1_2 + 2]
  const margin = corners ? 0 : CORNER_MARGIN
  /** Left, top, and how much further away other numbers have to be. */
  const places: [number, number, number][] = [
    [x + dx, y - dy - h, margin],
    [x + dx, y + dy, margin],
    [x - dx - w, y - dy - h, margin],
    [x - dx - w, y + dy, margin]
  ]
  if (!corners) {
    places.unshift(
      [x + r + 4, y - h / 2, 0],
      [x - r - 4 - w, y - h / 2, 0],
      [x - w / 2, y - r - 3 - h, 0],
      [x - w / 2, y + r + 3, 0]
    )
  }
  /** From the text at a,b to a circle's edge. */
  const gapTo = (c: Circle, a: number, b: number): number => {
    const across = Math.max(a - c.x, 0, c.x - a - w)
    const along = Math.max(b - c.y, 0, c.y - b - h)
    return Math.sqrt(across * across + along * along) - c.r
  }
  const readable = places.filter(([a, b]) => names.free(a, b, w, h))
  const clear = readable.filter(([a, b, more]) => {
    const least = gapTo({ x, y, r }, a, b) + more
    return numbered.every((c) => (c.x === x && c.y === y) || gapTo(c, a, b) > least)
  })
  const at =
    clear.find(([a, b]) => marks.free(a, b, w, h)) ??
    (cover ? clear[0] : undefined) ??
    (cover === 'anything' ? (readable[0] ?? places[0]) : undefined)
  if (!at) return
  names.take(at[0], at[1], w, h)
  ctx.strokeText(text, at[0], at[1] + h / 2)
  ctx.fillText(text, at[0], at[1] + h / 2)
}

/** A spot on the canvas, in px; `rank` 0 is the worst one. */
export interface DrawnSpot extends SpotMark {
  rank: number
  r: number
  /** Under a worse one, to leave its number readable. */
  under: boolean
}

/** Room (px) a spot's number takes in its circle, and whether it fits there. */
const NUMBER_H = 11
const numberWidth = (count: number): number => 7 * String(count).length
const hasNumber = (count: number, r: number): boolean =>
  count > 1 && numberWidth(count) + 4 <= 2 * r

/**
 * The spots on screen in the order they are drawn, the last one on top. Smaller ones go over larger
 * ones, to stay in sight beside them; but one that would cover a larger one's number goes under it,
 * so the worst spots can always be read, unless it is one of `raised`: those go over everything.
 */
export function inDrawOrder(
  marks: SpotMark[],
  v: MapView,
  size: Size,
  scale: SpotScale,
  raised: (string | null)[]
): DrawnSpot[] {
  const numbers = new Room()
  const under: DrawnSpot[] = []
  const over: DrawnSpot[] = []
  const top: DrawnSpot[] = []
  marks.forEach((m, rank) => {
    const [x, y] = toScreen(v, size, m.x, m.y)
    const r = scale.radius(m.count)
    if (x < -r - 4 || y < -r - 4 || x > size.w + r + 4 || y > size.h + r + 4) return
    const covers = !numbers.free(x - r, y - r, 2 * r, 2 * r)
    const up = covers && raised.includes(m.key)
    ;(up ? top : covers ? under : over).push({ ...m, x, y, r, rank, under: covers && !up })
    if (covers || !hasNumber(m.count, r)) return
    const w = numberWidth(m.count)
    numbers.take(x - w / 2, y - NUMBER_H / 2, w, NUMBER_H)
  })
  return [...under, ...over, ...top]
}

/** A round length for the scale bar: at most `most` mm. */
function barLength(most: number): number {
  const p = 10 ** Math.floor(Math.log10(most))
  return [5, 2, 1].map((n) => n * p).find((n) => n <= most) ?? p
}

function drawScaleBar(ctx: CanvasRenderingContext2D, v: MapView, { w, h }: Size): void {
  const mm = barLength(110 / v.scale)
  const len = mm * v.scale
  const x = w - 16 - len
  const y = h - 16
  ctx.fillStyle = SURFACE
  ctx.globalAlpha = 0.9
  ctx.beginPath()
  ctx.roundRect(x - 8, y - 21, len + 16, 28, 6)
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.strokeStyle = LANDMARK
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.moveTo(x, y - 5)
  ctx.lineTo(x, y)
  ctx.lineTo(x + len, y)
  ctx.lineTo(x + len, y - 5)
  ctx.stroke()
  ctx.fillStyle = LANDMARK
  ctx.font = `11px ${SANS}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(mm >= 1000 ? `${mm / 1000} m` : `${mm / 10} cm`, x + len / 2, y - 6)
}

/** Draws everything, on a canvas of `size` CSS px with `dpr` device px each. */
export function drawErrorMap(
  ctx: CanvasRenderingContext2D,
  size: Size,
  dpr: number,
  v: MapView,
  { map, roads, marks, scale, selected, hovered, open }: Scene
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = SURFACE
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const onScreen = (x: number, y: number, by: number): boolean =>
    x > -by && y > -by && x < size.w + by && y < size.h + by

  const seen: { p: MapPoint; x: number; y: number; r: number }[] = []
  if (map && roads) {
    drawRoads(ctx, map, roads, v, size, dpr)
    for (const p of map.points) {
      const [x, y] = toScreen(v, size, p.x, p.y)
      if (onScreen(x, y, 12)) seen.push({ p, x, y, r: sizeOf(p.type, v.scale) })
    }
    // the bigger symbols over the small dots
    seen.sort((a, b) => a.r - b.r)
    for (const { p, x, y, r } of seen) drawPoint(ctx, p.type, x, y, r)
  }

  const shown = inDrawOrder(marks, v, size, scale, [selected, hovered])
  const taken: Taken = { names: new Room(), marks: new Room(), numbered: [] }
  for (const { p, x, y, r } of seen) {
    if (isLandmark(p.type)) taken.marks.take(x - r, y - r, 2 * r, 2 * r)
  }
  // close up, the open spot gives way to its errors, each where it was
  const inside = v.scale >= DOTS_FROM ? open : null
  for (const m of shown) {
    if (inside && m.key === selected) {
      ctx.beginPath()
      ctx.arc(m.x, m.y, Math.max(m.r, inside.reach * v.scale), 0, 2 * Math.PI)
      ctx.fillStyle = scale.fill(m.count)
      ctx.globalAlpha = 0.12
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.lineWidth = 1.5
      ctx.strokeStyle = INK
      ctx.stroke()
      // see-through: where several errors were at one place, it gets darker
      ctx.globalAlpha = 0.45
      for (const d of inside.dots) {
        const [x, y] = toScreen(v, size, d.x, d.y)
        ctx.beginPath()
        ctx.arc(x, y, DOT, 0, 2 * Math.PI)
        ctx.fill()
      }
      ctx.globalAlpha = 1
      continue
    }
    ctx.beginPath()
    ctx.arc(m.x, m.y, m.r, 0, 2 * Math.PI)
    ctx.lineWidth = 3
    ctx.strokeStyle = SURFACE
    ctx.stroke()
    ctx.fillStyle = scale.fill(m.count)
    ctx.globalAlpha = 0.92
    ctx.fill()
    ctx.globalAlpha = 1
    if (m.key === selected || m.key === hovered) {
      ctx.beginPath()
      ctx.arc(m.x, m.y, m.r + 3, 0, 2 * Math.PI)
      ctx.lineWidth = m.key === selected ? 2.5 : 1.5
      ctx.strokeStyle = INK
      ctx.stroke()
    }
    ctx.font = `600 11px ${SANS}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (hasNumber(m.count, m.r)) {
      ctx.fillStyle = scale.ink(m.count)
      ctx.fillText(String(m.count), m.x, m.y + 0.5)
      if (!m.under) taken.numbered.push(m)
    }
    // the square inside the circle, more or less: a name can start in the corner beside it
    taken.marks.take(m.x - 0.8 * m.r, m.y - 0.8 * m.r, 1.6 * m.r, 1.6 * m.r)
  }

  // names: the open spot and the worst ones always, the others and the points close up
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 3
  ctx.strokeStyle = SURFACE
  ctx.fillStyle = INK
  ctx.font = `600 11px ${MONO}`
  const named = new Set<string>()
  for (const p of inside?.places ?? []) {
    const [x, y] = toScreen(v, size, p.x, p.y)
    writeBeside(ctx, taken, p.label, x, y, DOT, { cover: 'anything', corners: true })
    named.add(p.code)
  }
  const isMarked = (m: DrawnSpot): boolean => m.key === selected || m.key === hovered
  for (const m of shown.sort((a, b) => +isMarked(b) - +isMarked(a) || a.rank - b.rank)) {
    const marked = isMarked(m)
    // the name of a spot whose number is hidden would be taken for that of the one over it
    const worst = m.rank < NAMED && m.count > 1 && !m.under
    if (inside && m.key === selected) continue
    if (!marked && !worst && v.scale < LABELS_FROM) continue
    writeBeside(ctx, taken, m.label, m.x, m.y, m.r + (marked ? 3 : 0), {
      cover: marked ? 'anything' : worst ? 'marks' : undefined
    })
    named.add(m.label)
  }
  if (v.scale >= LABELS_FROM) {
    ctx.fillStyle = POINT_LABEL
    ctx.font = `10px ${MONO}`
    // landmarks first
    for (const { p, x, y, r } of seen.reverse()) {
      if (!named.has(p.code)) writeBeside(ctx, taken, p.code, x, y, r, { corners: true })
    }
  }
  drawScaleBar(ctx, v, size)
}
