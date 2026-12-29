// Which robot type a dump is, worked out the same way by the library and by the Robot types page
// (its preview of what a type's rules match), and what the notes of new types have in common.

import type { DetectionRule, Dump, RuleField } from './types'

type RuleDump = Pick<Dump, 'robot' | 'path'>

/** What a rule's pattern is matched against. */
const FIELD_VALUE: Record<RuleField, (d: RuleDump) => string | undefined> = {
  robot_type_name: (d) => d.robot.robotTypeName,
  robot_type: (d) => d.robot.robotType,
  robot_type_code: (d) => d.robot.robotTypeCode,
  robot_code: (d) => d.robot.robotCode,
  agv_model: (d) => d.robot.agvModel,
  path: (d) => d.path
}

/** Whether a rule matches a dump. One with no pattern, or an invalid one, matches none. */
export function ruleMatches(rule: DetectionRule, dump: RuleDump): boolean {
  const value = FIELD_VALUE[rule.field]?.(dump)
  if (value === undefined || !rule.pattern.trim()) return false
  try {
    return new RegExp(rule.pattern, 'i').test(value)
  } catch {
    return false
  }
}

/** The id of a dump's robot type: the one set by hand, else the one its rules detected. */
export const effectiveTypeId = (
  dump: Pick<Dump, 'overrideTypeId' | 'detectedTypeId'>
): string | null => dump.overrideTypeId ?? dump.detectedTypeId

/**
 * What a type's notes ask the agent to report. Saved notes are compared with this text
 * (refreshBuiltIns in src/main/robotTypes.ts): another wording leaves the old notes in place.
 */
export const reportDifferences = (model: string): string =>
  `If modules, log formats, fault codes, thresholds or sensors differ from what the skill describes, list them in a "Differences from the skill" section of the report and propose additions for these ${model} notes or for the skill.`
