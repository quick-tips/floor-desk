// What the error map's canvas, list and details share about its errors and spots.

import type { Place, Spot } from "../../../shared/errorMap";
import type { PathMap } from "../../../shared/pathMap";
import type { VosMapError, VosMapRobot } from "../../../shared/types";
import { t, tl } from "./i18n";

/** An error with the place it is counted at. */
export type PlacedError = VosMapError & { place: Place }
export type MapSpot = Spot<PlacedError>

/** The map's kinds of points (shown with t()); plain path points go without. */
const POINT_TYPES: Record<string, string> = {
  STORAGE: tl('Storage'),
  CACHE_SLOT: tl('Buffer slot'),
  STATION_CHARGER: tl('Charger'),
  WORK_STATION: tl('Workstation'),
  WAITING: tl('Waiting point'),
  TURNING: tl('Turning point'),
  FORBIDDEN: tl('No-entry point'),
  ASSIST: tl('Auxiliary point')
}

/** What kind of point it is; '' for a plain path point. */
export function pointType(type: string): string {
  if (type === 'PATH') return ''
  return POINT_TYPES[type] ? t(POINT_TYPES[type]) : type
}

/** "0869" at a map point, "near 0869" beside one, else its position in m. */
export function placeName(map: PathMap | null, p: Place): string {
  const code = map?.points[p.point]?.code
  if (!code) return `${(p.x / 1000).toFixed(1)}, ${(p.y / 1000).toFixed(1)} m`
  return p.fromPoint ? t('near {point}', { point: code }) : code
}

export const robotName = (r: VosMapRobot | undefined): string =>
  r?.robot.code || r?.robot.ip || r?.robot.vin || '?'

/** How many of `items` have each key, the most first. */
export function countBy<T, K>(items: T[], keyOf: (item: T) => K): { key: K; count: number }[] {
  const n = new Map<K, number>()
  for (const x of items) n.set(keyOf(x), (n.get(keyOf(x)) ?? 0) + 1)
  return [...n].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count)
}
