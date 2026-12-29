import {
  type Dump,
  type RobotType,
  SKILL_ID,
  type VosFault,
  type VosRobot
} from '../../../shared/types'
import { tp } from './i18n'

/** A robot to download logs from: its VOS number and/or IP (the number is looked up by IP). */
export interface LogsRobot {
  no?: string | number
  ip?: string
  /** Robot code or IP, for the title and the file name. */
  label: string
  /** VOS's status: 0 offline, 1 online, 2 under repair. */
  status?: number
}

export function logsRobotOf(r: VosRobot): LogsRobot {
  return { no: r.no, ip: r.ip, label: r.code || r.ip || r.vin, status: r.status }
}

/** An error as the agent is told it (in English), when a robot's logs are downloaded for it. */
export function faultEvent(robot: VosRobot, f: VosFault): string {
  return `Error ${f.code || '(no code)'}${f.desc ? ` "${f.desc}"` : ''} on ${robot.code || robot.vin}, ${f.startTime ?? '?'} → ${f.endTime ?? 'still active'}`
}

/** The dump's effective robot type: manual override first, then auto-detection. */
export function typeOf(d: Dump, types: RobotType[]): RobotType | undefined {
  const id = d.overrideTypeId ?? d.detectedTypeId
  return types.find((t) => t.id === id)
}

export interface UnmatchedModel {
  /** robot_type_name from params-v9.json (or robot_type_code when the name is missing). */
  model: string
  field: 'robot_type_name' | 'robot_type_code'
  /** Chassis family, e.g. QINGLUAN. */
  family?: string
  dumps: Dump[]
}

/** Robot models present in the library that no robot type matches (and that aren't overridden manually). */
export function unmatchedModels(dumps: Dump[], types: RobotType[]): UnmatchedModel[] {
  const byModel = new Map<string, UnmatchedModel>()
  for (const d of dumps) {
    if (typeOf(d, types)) continue
    const name = d.robot.robotTypeName
    const code = d.robot.robotTypeCode
    if (!name && !code) continue // no params-v9.json - can only be typed manually or by a path rule
    const model = (name ?? code)!
    const entry = byModel.get(model) ?? {
      model,
      field: name ? 'robot_type_name' : 'robot_type_code',
      family: d.robot.robotType,
      dumps: []
    }
    entry.dumps.push(d)
    byModel.set(model, entry)
  }
  return [...byModel.values()].sort((a, b) => b.dumps.length - a.dumps.length)
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * A pre-filled robot type for a new model. Vendor is copied from an existing type whose dumps share
 * the same chassis family (robot_type).
 */
export function suggestType(
  m: UnmatchedModel,
  dumps: Dump[],
  types: RobotType[]
): Partial<RobotType> {
  const sibling = m.family
    ? types.find((t) =>
        dumps.some((d) => d.robot.robotType === m.family && typeOf(d, types)?.id === t.id)
      )
    : undefined
  return {
    name: sibling?.vendor ? `${sibling.vendor} ${m.model}` : m.model,
    vendor: sibling?.vendor ?? '',
    description: m.family
      ? tp(
          m.dumps.length,
          'Created from {n} dump with {field} {model} ({family}).',
          'Created from {n} dumps with {field} {model} ({family}).',
          { field: m.field, model: m.model, family: m.family }
        )
      : tp(
          m.dumps.length,
          'Created from {n} dump with {field} {model}.',
          'Created from {n} dumps with {field} {model}.',
          { field: m.field, model: m.model }
        ),
    rules: [
      {
        field: m.field,
        pattern:
          m.field === 'robot_type_name' ? `^${escapeRegex(m.model)}$` : `^${escapeRegex(m.model)}`
      }
    ],
    notes: [
      `The diagnosis skill (${SKILL_ID}) has not been checked against ${m.model} yet.`,
      `If modules, log formats, fault codes, thresholds or sensors differ from what the skill describes, list them in a "Differences from the skill" section of the report and propose additions for these ${m.model} notes or for the skill.`
    ].join('\n')
  }
}
