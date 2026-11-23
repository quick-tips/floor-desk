import { join } from 'path'
import type { Dump, RobotType } from '../shared/types'
import { broadcast, exists, paths, readJson, slugify, writeJson, shortId } from './util'

const file = (): string => join(paths.data, 'robot-types.json')
let cache: RobotType[] | null = null

const migrationsFile = (): string => join(paths.data, 'migrations.json')

export async function getRobotTypes(): Promise<RobotType[]> {
  if (cache) return cache
  const firstRun = !(await exists(file()))
  cache = firstRun ? [] : await readJson<RobotType[]>(file(), [])
  // Add built-in types this profile hasn't seen yet. Each one is added only once,
  // so a type the user deletes stays deleted.
  const applied = await readJson<string[]>(migrationsFile(), [])
  const defaults = await builtInTypes()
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
  if (changed) await writeJson(file(), cache)
  await writeJson(migrationsFile(), applied)
  return cache
}

const SHARED_SKILL = 'quicktron-agv-log-diagnosis'

/** Model notes are passed to the agent with every analysis of that robot type. */
function unverifiedModelNotes(model: string): string {
  return [
    `The shared skill (${SHARED_SKILL}) was written from M5 dumps and has not been checked against ${model} yet.`,
    `${model} is expected to use mostly the same dump layout (params-v9.json, nav_client/, mcu_logger/, camera_server_ipu/, ...) and fault-code families, possibly with minor differences.`,
    `If modules, log formats, fault codes, thresholds or sensors differ from what the skill describes, list them in a "Differences from the skill" section of the report and propose additions for these ${model} notes or for the skill.`
  ].join('\n')
}

async function builtInTypes(): Promise<RobotType[]> {
  const hasShared = await exists(join(paths.skills, SHARED_SKILL, 'SKILL.md'))
  const skills = hasShared ? [SHARED_SKILL] : []
  return [
    {
      id: 'quicktron-m5',
      name: 'Quicktron M5',
      vendor: 'Quicktron',
      description:
        'QingLuan-chassis QR-navigation AMR (robot_type_name M5). Reference model of the shared skill.',
      color: '#38bdf8',
      rules: [{ field: 'robot_type_name', pattern: '^M5$' }],
      skills,
      notes: `Reference model: the shared skill's playbooks and worked example come from M5 dumps (QingLuan chassis, QR-code navigation).`
    },
    {
      id: 'quicktron-m100',
      name: 'Quicktron M100',
      vendor: 'Quicktron',
      description:
        'Detection rules are a guess (robot_type_name M100 / robot_type_code M100…) until the first M100 dump confirms them.',
      color: '#34d399',
      rules: [
        { field: 'robot_type_name', pattern: '^M100$' },
        { field: 'robot_type_code', pattern: '^M100' }
      ],
      skills,
      notes: unverifiedModelNotes('M100')
    },
    {
      id: 'quicktron-c56',
      name: 'Quicktron C56',
      vendor: 'Quicktron',
      description:
        'Detection rules are a guess (robot_type_name C56 / robot_type_code C56…) until the first C56 dump confirms them.',
      color: '#fbbf24',
      rules: [
        { field: 'robot_type_name', pattern: '^C56$' },
        { field: 'robot_type_code', pattern: '^C56' }
      ],
      skills,
      notes: unverifiedModelNotes('C56')
    }
  ]
}

export async function saveRobotType(t: RobotType): Promise<RobotType[]> {
  const list = [...(await getRobotTypes())]
  const clean: RobotType = {
    ...t,
    id: t.id || `${slugify(t.name) || 'robot'}-${shortId()}`,
    name: t.name.trim() || 'Unnamed robot type',
    rules: t.rules.filter((r) => r.pattern.trim() !== '')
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

/** Remove a deleted skill from every robot type. */
export async function forgetSkill(skillId: string): Promise<void> {
  const list = await getRobotTypes()
  let changed = false
  for (const t of list) {
    if (t.skills.includes(skillId)) {
      t.skills = t.skills.filter((s) => s !== skillId)
      changed = true
    }
  }
  if (changed) {
    await writeJson(file(), list)
    broadcast('robotTypes:changed')
  }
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
