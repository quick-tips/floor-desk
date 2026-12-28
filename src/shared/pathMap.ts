// A site's floor map as its robots drive it: the points and the roads between them. Every robot
// carries it, and VOS's proxy passes it on (vos.getPathMap):
//
//   GET /proxy/agvproxy/walle/path.json?ip=<robot>&port=8080
//     -> {mapName, mapCode, warehouseCode, floorBalance,
//         points: [["code", "pointType", "position", "attrs"], ["1000", "PATH", [x, y, z], {}], …],
//         lines:  [["code", "lineType", "points", "attrs"],
//                  ["0122_0146", "ROAD", ["0122", "0146"], {length}], …]}
//
//   GET /proxy/agvproxy/walle/map.json?ip=<robot>&port=8080   (optional: floor QR codes per point)
//     -> {pointList: [{barCode, pointCode, x, y, offsetAngle}, …]}
//
// Positions are in mm, x to the right and y up. A road is one way from its first point to its
// second; two-way roads come as two lines. An "ARC" line curves through attrs.referencePoints
// [[x, y], [x, y]] (mm), the control points of a cubic Bézier.
//
// The parser is FloorPilot's (its src/vos/pathMap.ts), which reads the same files.

export interface MapPoint {
  code: string
  /** PATH, STORAGE, CACHE_SLOT, WORK_STATION, STATION_CHARGER, WAITING, FORBIDDEN… */
  type: string
  /** mm */
  x: number
  y: number
  /** Display name, when the map gives one. */
  name?: string
  /** The floor QR code at the point, when the robot's map.json has it. */
  barCode?: string
}

export interface MapLine {
  /** Indexes into points: from a to b. */
  a: number
  b: number
  /** Only from a to b (else both ways). */
  oneWay: boolean
  /** A curve's Bézier control points, mm: [x1, y1, x2, y2]. */
  curve?: [number, number, number, number]
}

export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface PathMap {
  name: string
  code: string
  points: MapPoint[]
  lines: MapLine[]
  bounds: Bounds
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())
const num = (v: unknown): number | null => {
  if (typeof v !== 'number' && (typeof v !== 'string' || !v.trim())) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * The rows of a table sent as [header, ...rows], each row as an object by the header's names.
 * Rows sent as objects already pass as they are.
 */
function table(v: unknown, names: string[]): Rec[] {
  if (!Array.isArray(v) || !v.length) return []
  const head = v[0]
  const cols =
    Array.isArray(head) &&
    head.every((h) => typeof h === 'string') &&
    names.some((n) => head.includes(n))
      ? (head as string[])
      : null
  const rows = cols ? v.slice(1) : v
  const order = cols ?? names
  return rows.map((r) =>
    Array.isArray(r) ? Object.fromEntries(order.map((k, i) => [k, r[i]])) : isRec(r) ? r : {}
  )
}

/** Point code -> floor QR code, from /walle/map.json. */
function barCodesOf(qrBody: unknown): Map<string, string> {
  const out = new Map<string, string>()
  const root =
    isRec(qrBody) && isRec(qrBody.data) && !Array.isArray(qrBody.pointList) ? qrBody.data : qrBody
  if (!isRec(root) || !Array.isArray(root.pointList)) return out
  for (const r of root.pointList) {
    if (!isRec(r)) continue
    const code = str(r.pointCode ?? r.code)
    const qr = str(r.barCode ?? r.barCode64 ?? r.barcode)
    if (code && qr) out.set(code, qr)
  }
  return out
}

/** A robot's path.json (with its map.json, when it has one), read loosely; null without points. */
export function parsePathMap(body: unknown, qrBody?: unknown): PathMap | null {
  const root = isRec(body) && isRec(body.data) && !Array.isArray(body.points) ? body.data : body
  if (!isRec(root)) return null

  const qrByCode = barCodesOf(qrBody)
  const points: MapPoint[] = []
  const index = new Map<string, number>()
  const bounds: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const r of table(root.points, ['code', 'pointType', 'position', 'attrs'])) {
    const code = str(r.code ?? r.pointCode)
    const pos = Array.isArray(r.position) ? r.position : [r.x, r.y]
    const x = num(pos[0])
    const y = num(pos[1])
    if (!code || x === null || y === null || index.has(code)) continue
    index.set(code, points.length)
    points.push({
      code,
      type: (str(r.pointType ?? r.type) || 'PATH').toUpperCase(),
      x,
      y,
      name: (isRec(r.attrs) && str(r.attrs.pointName)) || undefined,
      barCode: qrByCode.get(code)
    })
    bounds.minX = Math.min(bounds.minX, x)
    bounds.minY = Math.min(bounds.minY, y)
    bounds.maxX = Math.max(bounds.maxX, x)
    bounds.maxY = Math.max(bounds.maxY, y)
  }
  if (!points.length) return null

  // one entry per pair of points (and shape): two-way when both directions come
  const byPair = new Map<string, MapLine>()
  for (const r of table(root.lines, ['code', 'lineType', 'points', 'attrs'])) {
    const ends = Array.isArray(r.points) ? r.points : [r.startPoint, r.endPoint]
    const a = index.get(str(ends[0]))
    const b = index.get(str(ends[1]))
    if (a === undefined || b === undefined || a === b) continue
    let curve: MapLine['curve']
    const ref = isRec(r.attrs) ? r.attrs.referencePoints : undefined
    if (str(r.lineType).toUpperCase() === 'ARC' && Array.isArray(ref) && ref.length >= 2) {
      const c = [ref[0]?.[0], ref[0]?.[1], ref[1]?.[0], ref[1]?.[1]].map(num)
      if (c.every((n) => n !== null)) curve = c as [number, number, number, number]
    }
    const back = byPair.get(
      `${b}>${a}${curve ? `:${[curve[2], curve[3], curve[0], curve[1]].join(',')}` : ''}`
    )
    if (back) {
      back.oneWay = false
      continue
    }
    const key = `${a}>${b}${curve ? `:${curve.join(',')}` : ''}`
    if (!byPair.has(key)) byPair.set(key, { a, b, oneWay: true, curve })
  }

  return {
    name: str(root.mapName),
    code: str(root.mapCode),
    points,
    lines: [...byPair.values()],
    bounds
  }
}
