// The floor map the errors of a location are drawn on (see shared/pathMap.ts). One of the location's
// robots gives it, through VOS. The last one read is kept on disk, so the error map has it at once,
// and still has it when no robot answers.

import { join } from "path";
import type { FloorMap, VosRobot } from "../shared/types";
import { parsePathMap } from "../shared/pathMap";
import { t } from "../shared/i18n";
import { getSettings, normalizeServer, resolveLocation } from "./settings";
import { errMsg, paths, readJson, writeJson } from "./util";
import * as vos from "./vos";

/** Robots asked at the same time; the first map to arrive is taken. */
const ASK_AT_ONCE = 3
/** Robots asked in all before giving up. */
const ASK_AT_MOST = 9
/** Goes up when PathMap changes: a map kept in an older form is not used. */
const FORMAT = 1

interface KeptMap extends FloorMap {
  /** The VOS server it came through: a location moved to another server has another floor. */
  server: string
  format: number
}

const fileOf = (locationId: string): string => join(paths.data, 'floor-maps', `${locationId}.json`)

/** The location's floor map as last read; null when it never was. */
export async function getFloorMap(locationId: string): Promise<FloorMap | null> {
  const loc = resolveLocation(await getSettings(), locationId)
  const kept = await readJson<KeptMap | null>(fileOf(loc.id), null)
  if (kept?.format !== FORMAT || kept.server !== normalizeServer(loc.vosServer)) return null
  const { robot, chosen, readAt, map } = kept
  return { locationId: loc.id, robot, chosen, readAt, map }
}

/**
 * Reads the location's floor map from one of its robots and keeps it. `ip`: from that robot, now and
 * the next times; '' from whichever online robot answers first; undefined as the last time.
 */
export async function readFloorMap(locationId: string, ip?: string): Promise<FloorMap> {
  const loc = resolveLocation(await getSettings(), locationId)
  const last = await getFloorMap(loc.id)
  const chosen = ip ?? (last?.chosen ? last.robot.ip : '')
  const listed = (await vos.listAllRobots(loc.id)).filter((r) => r.ip)
  const ask = chosen
    ? listed.filter((r) => r.ip === chosen)
    : listed.filter((r) => r.status === 1).slice(0, ASK_AT_MOST)
  if (!ask.length) {
    throw new Error(
      chosen
        ? t("No robot with IP {ip} in VOS's robot list", { ip: chosen })
        : t('VOS lists no robot online at {name}: the floor map is read from one.', {
            name: loc.name
          })
    )
  }

  const from = async (r: VosRobot): Promise<FloorMap> => {
    const answer = await vos.getPathMap(loc.id, r.ip ?? '')
    const map = parsePathMap(answer.path, answer.map)
    if (!map) throw new Error(t('{robot} answered without a floor map', { robot: r.code || r.ip! }))
    return {
      locationId: loc.id,
      robot: { ip: r.ip ?? '', code: r.code },
      chosen: !!chosen,
      readAt: Date.now(),
      map
    }
  }
  let why: unknown
  for (let i = 0; i < ask.length; i += ASK_AT_ONCE) {
    try {
      const read = await Promise.any(ask.slice(i, i + ASK_AT_ONCE).map(from))
      const kept: KeptMap = { ...read, server: normalizeServer(loc.vosServer), format: FORMAT }
      await writeJson(fileOf(loc.id), kept)
      return read
    } catch (e) {
      why = e instanceof AggregateError ? e.errors[0] : e
    }
  }
  throw new Error(errMsg(why))
}
