// What the tools of an agent run start from (see tools.ts): the analysis the run is for, its dump,
// its robot in VOS, and the robot's clock, which times go in and come out on.

import type { AnalysisMeta, Dump, Settings, VosRobot } from '../../shared/types'
import { type RobotClock, robotClock } from '../../shared/vos'
import { getMeta, listAnalyses } from '../agent'
import { getDump } from '../library'
import { getSettings } from '../settings'
import { fetchDumpErrors, getDumpErrors } from '../vos'

export interface Ctx {
  meta: AnalysisMeta
  dump: Dump
  settings: Settings
  clock: RobotClock
}

export async function contextOf(analysisId: string): Promise<Ctx> {
  await listAnalyses()
  const meta = getMeta(analysisId)
  if (!meta) throw new Error('This analysis was deleted.')
  const dump = await getDump(meta.dumpId)
  if (!dump) throw new Error(`The dump ${meta.dumpName} is no longer in the library.`)
  return { meta, dump, settings: await getSettings(), clock: robotClock(dump) }
}

/** A time the agent gave: "YYYY-MM-DD HH:mm[:ss]" on the robot's clock, or "now". */
export function timeArg(s: string, clock: RobotClock): number {
  if (s.trim().toLowerCase() === 'now') return Date.now()
  const t = clock.toEpoch(s.trim())
  if (t === null) {
    throw new Error(
      `"${s}" is not a time. Give "YYYY-MM-DD HH:mm:ss" on the robot's clock (${clock.label}), as its log lines print it, or "now".`
    )
  }
  return t
}

export function clockNote(ctx: Ctx): string {
  return ctx.clock.known
    ? `Times are on the robot's clock (${ctx.clock.label}), like its log timestamps.`
    : "The robot's UTC offset was not found in the dump, so times are on this computer's clock: check the offset against the log timestamps before matching them."
}

/** This robot in VOS: from the dump's VOS cache, fetched (and cached) when there is none yet. */
export async function robotOf(ctx: Ctx): Promise<VosRobot> {
  const cached = await getDumpErrors(ctx.dump.id)
  const errors = cached?.robot ? cached : await fetchDumpErrors(ctx.dump.id)
  if (!errors.robot) {
    throw new Error(
      `This robot was not found in VOS${errors.error ? `: ${errors.error}` : ''}. The user can enter its VIN in the dump's VOS panel.`
    )
  }
  return errors.robot
}

export const robotName = (r: { code?: string; ip?: string; vin?: string }): string =>
  [r.code, r.ip, r.vin && `VIN ${r.vin}`].filter(Boolean).join(' / ') || 'unknown robot'

export const oneLine = (s: string, max = 300): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
