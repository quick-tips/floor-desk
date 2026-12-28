import { join } from 'path'
import { type Dump, LEGACY_SKILL_ID, type RobotType, SKILL_ID } from '../shared/types'
import { broadcast, exists, paths, readJson, shortId, slugify, writeJson } from './util'

const file = (): string => join(paths.data, 'robot-types.json')
let cache: RobotType[] | null = null

const migrationsFile = (): string => join(paths.data, 'migrations.json')

export async function getRobotTypes(): Promise<RobotType[]> {
  if (cache) return cache
  const firstRun = !(await exists(file()))
  cache = firstRun ? [] : await readJson<RobotType[]>(file(), [])
  // Drop the retired per-type `skills` field saved by older versions.
  for (const t of cache) delete (t as RobotType & { skills?: string[] }).skills
  // Add built-in types this profile hasn't seen yet. Each one is added only once,
  // so a type the user deletes stays deleted.
  const applied = await readJson<string[]>(migrationsFile(), [])
  const defaults = builtInTypes()
  let changed = firstRun
  for (const t of defaults) {
    const key = `builtin:${t.id}`
    if (applied.includes(key)) continue
    applied.push(key)
    if (!cache.some((x) => x.id === t.id)) {
      cache.push(t)
      changed = true
    }
  }
  if (refreshBuiltIns(cache, defaults)) changed = true
  if (changed) await writeJson(file(), cache)
  await writeJson(migrationsFile(), applied)
  return cache
}

const reportDifferences = (model: string): string =>
  `If modules, log formats, fault codes, thresholds or sensors differ from what the skill describes, list them in a "Differences from the skill" section of the report and propose additions for these ${model} notes or for the skill.`

/** Model notes are passed to the agent with every analysis of that robot type. */
function checkedModelNotes(model: string): string {
  return [
    `The diagnosis skill (${SKILL_ID}) has been checked against ${model} dumps: its references/models.md (skill 1.4.0 and newer) says what is normal on this model.`,
    reportDifferences(model)
  ].join('\n')
}

/**
 * Until skill 1.4.0 the M100 and C56 types said the skill had not been checked against them and their
 * rules were a guess. A type is only added once, so replace that in saved types too, unless it was edited.
 */
function refreshBuiltIns(saved: RobotType[], defaults: RobotType[]): boolean {
  let changed = false
  for (const [id, model] of [
    ['quicktron-m100', 'M100'],
    ['quicktron-c56', 'C56']
  ]) {
    const type = saved.find((t) => t.id === id)
    const now = defaults.find((t) => t.id === id)
    if (!type || !now) continue
    const oldNotes = [
      `The shared skill (${LEGACY_SKILL_ID})`,
      `The diagnosis skill (${SKILL_ID})`
    ].map((skill) =>
      [
        `${skill} was written from M5 dumps and has not been checked against ${model} yet.`,
        `${model} is expected to use mostly the same dump layout (params-v9.json, nav_client/, mcu_logger/, camera_server_ipu/, ...) and fault-code families, possibly with minor differences.`,
        reportDifferences(model)
      ].join('\n')
    )
    if (oldNotes.includes(type.notes)) {
      type.notes = now.notes
      changed = true
    }
    if (
      type.description ===
      `Detection rules are a guess (robot_type_name ${model} / robot_type_code ${model}…) until the first ${model} dump confirms them.`
    ) {
      type.description = now.description
      changed = true
    }
  }
  return changed
}

function builtInTypes(): RobotType[] {
  return [
    {
      id: 'quicktron-m5',
      name: 'Quicktron M5',
      vendor: 'Quicktron',
      description:
        'QingLuan-chassis QR-navigation AMR (robot_type_name M5). Reference model of the diagnosis skill.',
      color: '#38bdf8',
      rules: [{ field: 'robot_type_name', pattern: '^M5$' }],
      notes: `Reference model: the diagnosis skill's first playbooks came from M5 dumps (QingLuan chassis, QR-code navigation).`
    },
    {
      id: 'quicktron-m100',
      name: 'Quicktron M100',
      vendor: 'Quicktron',
      description:
        'Carrier that lifts and turns a rack (robot_type_code M100…, robot_type CARRIER).',
      color: '#34d399',
      rules: [
        { field: 'robot_type_name', pattern: '^M100$' },
        { field: 'robot_type_code', pattern: '^M100' }
      ],
      notes: checkedModelNotes('M100')
    },
    {
      id: 'quicktron-c56',
      name: 'Quicktron C56',
      vendor: 'Quicktron',
      description:
        'Workbin robot with an arm that clamps bins or holds them by vacuum (robot_type_code C56…, robot_type WORKBIN_CLAMP or WORKBIN_VACUUM).',
      color: '#fbbf24',
      rules: [
        { field: 'robot_type_name', pattern: '^C56$' },
        { field: 'robot_type_code', pattern: '^C56' }
      ],
      notes: checkedModelNotes('C56')
    }
  ]
}

export async function saveRobotType(t: RobotType): Promise<RobotType[]> {
  const list = [...(await getRobotTypes())]
  const clean: RobotType = {
    id: t.id || `${slugify(t.name) || 'robot'}-${shortId()}`,
    name: t.name.trim() || 'Unnamed robot type',
    vendor: t.vendor,
    description: t.description,
    color: t.color,
    rules: t.rules.filter((r) => r.pattern.trim() !== ''),
    notes: t.notes
  }
  const i = list.findIndex((x) => x.id === clean.id)
  if (i >= 0) list[i] = clean
  else list.push(clean)
  cache = list
  await writeJson(file(), list)
  broadcast('robotTypes:changed')
  return list
}

export async function deleteRobotType(id: string): Promise<RobotType[]> {
  cache = (await getRobotTypes()).filter((t) => t.id !== id)
  await writeJson(file(), cache)
  broadcast('robotTypes:changed')
  return cache
}

function fieldValue(dump: Pick<Dump, 'robot' | 'path'>, field: string): string | undefined {
  switch (field) {
    case 'robot_type_name':
      return dump.robot.robotTypeName
    case 'robot_type':
      return dump.robot.robotType
    case 'robot_type_code':
      return dump.robot.robotTypeCode
    case 'robot_code':
      return dump.robot.robotCode
    case 'agv_model':
      return dump.robot.agvModel
    case 'path':
      return dump.path
    default:
      return undefined
  }
}

export function detectType(dump: Pick<Dump, 'robot' | 'path'>, types: RobotType[]): string | null {
  for (const t of types) {
    for (const r of t.rules) {
      const v = fieldValue(dump, r.field)
      if (v === undefined) continue
      try {
        if (new RegExp(r.pattern, 'i').test(v)) return t.id
      } catch {
        // invalid regex - ignore the rule
      }
    }
  }
  return null
}

export function effectiveTypeId(dump: Dump): string | null {
  return dump.overrideTypeId ?? dump.detectedTypeId
}
