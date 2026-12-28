// The robot filters of a page that shows many robots at once: what there is to pick from, and which
// robots a pick leaves. components/RobotFilters draws them.

/** A robot to filter by; `id` is what its page knows it by. */
export interface FilterRobot {
  id: string
  ip?: string
  code?: string
  /** Bot model kind, e.g. M5, C56, M100. */
  kind?: string
  /** Primary / secondary category, e.g. QINGLUAN / QL. */
  type?: string
  subType?: string
}

/** What is picked: empty means all. */
export interface RobotPick {
  kinds: string[]
  type: string
  subType: string
  /** One robot. */
  id: string
}

export const ALL_ROBOTS: RobotPick = { kinds: [], type: '', subType: '', id: '' }

/** A pick as it applies to the robots there are: what none of them has any more is left out. */
export interface RobotFilter extends RobotPick {
  /** Every bot kind and how many robots are of it. */
  allKinds: { kind: string; count: number }[]
  /** The categories of the picked kinds, and the subcategories of the picked category. */
  types: string[]
  subTypes: string[]
  /** The robots of the picked kinds and categories (all of them when none is picked), by code. */
  matching: FilterRobot[]
  /** Whether a kind or a category is picked. */
  narrowed: boolean
}

const natural = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

const valuesOf = (xs: (string | undefined)[]): string[] =>
  [...new Set(xs.filter((x): x is string => !!x))].sort(natural)

/** What robots are called in lists, and sorted by. */
export const robotLabel = (r: { code?: string; ip?: string; id?: string }): string =>
  r.code || r.ip || r.id || ''

export function robotFilter(robots: FilterRobot[], pick: RobotPick): RobotFilter {
  const counts = new Map<string, number>()
  for (const r of robots) if (r.kind) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1)
  const allKinds = [...counts.keys()].sort(natural).map((kind) => ({
    kind,
    count: counts.get(kind) ?? 0
  }))
  const kinds = pick.kinds.filter((k) => counts.has(k))
  const ofKind = kinds.length ? robots.filter((r) => !!r.kind && kinds.includes(r.kind)) : robots

  const types = valuesOf(ofKind.map((r) => r.type))
  const type = types.includes(pick.type) ? pick.type : ''
  const ofType = type ? ofKind.filter((r) => r.type === type) : ofKind

  const subTypes = valuesOf(ofType.map((r) => r.subType))
  const subType = subTypes.includes(pick.subType) ? pick.subType : ''
  const matching = (subType ? ofType.filter((r) => r.subType === subType) : [...ofType]).sort(
    (a, b) => natural(robotLabel(a), robotLabel(b))
  )
  return {
    kinds,
    type,
    subType,
    id: matching.some((r) => r.id === pick.id) ? pick.id : '',
    allKinds,
    types,
    subTypes,
    matching,
    narrowed: kinds.length > 0 || !!type || !!subType
  }
}
