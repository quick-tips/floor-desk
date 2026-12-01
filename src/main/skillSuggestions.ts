// Changes to the diagnosis skill that agents proposed (the MCP tool suggest_skill_update), kept for
// the Skill page in data/skill-suggestions.json. They outlive the analyses that made them: deleting
// an analysis keeps its suggestions, whose sightings still name it.

import { join } from 'path'
import type {
  FindingConfidence,
  SkillSuggestion,
  SkillSuggestionSighting,
  SkillSuggestionStatus
} from '../shared/types'
import { broadcast, nowIso, paths, readJson, shortId, writeJson } from './util'

const file = (): string => join(paths.data, 'skill-suggestions.json')

interface Store {
  suggestions: SkillSuggestion[]
}

let cache: SkillSuggestion[] | null = null
/** Writes one at a time, so two agents suggesting at once don't lose one. */
let queue: Promise<unknown> = Promise.resolve()

async function load(): Promise<SkillSuggestion[]> {
  if (!cache) {
    const s = await readJson<Store | null>(file(), null)
    cache = Array.isArray(s?.suggestions) ? s.suggestions : []
  }
  return cache
}

function change<T>(fn: (all: SkillSuggestion[]) => T | Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const all = await load()
    const out = await fn(all)
    await writeJson(file(), { suggestions: all } satisfies Store)
    broadcast('skillSuggestions:changed')
    return out
  })
  queue = run.catch(() => undefined)
  return run
}

/** Newest first. */
export async function listSkillSuggestions(): Promise<SkillSuggestion[]> {
  return [...(await load())].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function getSkillSuggestion(id: string): Promise<SkillSuggestion | undefined> {
  return (await load()).find((s) => s.id === id)
}

export interface NewSkillSuggestion {
  file: string
  title: string
  change: string
  confidence: FindingConfidence
  check?: string
  sighting: Omit<SkillSuggestionSighting, 'at'>
}

export function addSkillSuggestion(input: NewSkillSuggestion): Promise<SkillSuggestion> {
  return change((all) => {
    const at = nowIso()
    const s: SkillSuggestion = {
      id: shortId() + shortId(),
      file: input.file,
      title: input.title,
      change: input.change,
      confidence: input.confidence,
      ...(input.check ? { check: input.check } : {}),
      status: 'open',
      createdAt: at,
      updatedAt: at,
      sightings: [{ ...input.sighting, at }]
    }
    all.push(s)
    return s
  })
}

/**
 * Another analysis ran into the problem a suggestion is about. One sighting per analysis: a second
 * call from the same analysis replaces its reason. A suggestion marked done opens again, as the
 * problem is back.
 */
export function addSighting(
  id: string,
  sighting: Omit<SkillSuggestionSighting, 'at'>
): Promise<SkillSuggestion> {
  return change((all) => {
    const s = all.find((x) => x.id === id)
    if (!s) throw new Error(`No skill suggestion ${id}`)
    const at = nowIso()
    s.sightings = [
      ...s.sightings.filter((x) => x.analysisId !== sighting.analysisId),
      { ...sighting, at }
    ]
    if (s.status === 'done') s.status = 'open'
    s.updatedAt = at
    return s
  })
}

export function setSkillSuggestionStatus(id: string, status: SkillSuggestionStatus): Promise<void> {
  return change((all) => {
    const s = all.find((x) => x.id === id)
    if (!s) return
    s.status = status
    s.updatedAt = nowIso()
  })
}

export function deleteSkillSuggestion(id: string): Promise<void> {
  return change((all) => {
    const i = all.findIndex((x) => x.id === id)
    if (i >= 0) all.splice(i, 1)
  })
}
