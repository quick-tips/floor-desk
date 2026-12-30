// The Issues page's list: problems at a location followed until they are solved, kept in
// data/issues.json. An issue names the dumps, analyses and tickets it is about, and goes on naming
// them after they are deleted.

import { promises as fsp } from 'fs'
import { join } from 'path'
import { t } from '../shared/i18n'
import {
  type Issue,
  ISSUE_STATUSES,
  type IssueInput,
  type IssueLink,
  TICKET_PRIORITIES
} from '../shared/types'
import { broadcast, nowIso, paths, shortId, writeJson } from './util'

const file = (): string => join(paths.data, 'issues.json')

interface Store {
  /** The number the next issue gets: a deleted issue's is not given again. */
  next: number
  issues: Issue[]
}

let cache: Store | null = null
/** Changes one at a time, so that the last one written is the last one made. */
let queue: Promise<unknown> = Promise.resolve()

/** Throws when the file is there but can't be read, so that no change replaces it with an empty one. */
async function load(): Promise<Store> {
  if (cache) return cache
  let text: string
  try {
    text = await fsp.readFile(file(), 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    return (cache = { next: 1, issues: [] })
  }
  let saved: Partial<Store> | null = null
  try {
    saved = JSON.parse(text) as Partial<Store> | null
  } catch {
    // said below
  }
  if (!Array.isArray(saved?.issues)) {
    throw new Error(t("The saved issues can't be read: {file}", { file: file() }))
  }
  const last = Math.max(0, ...saved.issues.map((i) => i.number))
  // issues saved before they could have tickets
  const issues = saved.issues.map((i) => ({ ...i, tickets: i.tickets ?? [] }))
  return (cache = { next: Math.max(saved.next ?? 1, last + 1), issues })
}

/** `fn` changes a copy, which takes the list's place once it is on disk. */
function change<T>(fn: (s: Store) => T): Promise<T> {
  const run = queue.then(async () => {
    const s = structuredClone(await load())
    const out = fn(s)
    await writeJson(file(), s)
    cache = s
    broadcast('issues:changed')
    return out
  })
  queue = run.catch(() => undefined)
  return run
}

function find(s: Store, id: string): Issue {
  const issue = s.issues.find((x) => x.id === id)
  if (!issue) throw new Error(t('This issue was deleted.'))
  return issue
}

const links = (all: IssueLink[]): IssueLink[] =>
  [...new Map(all.map((l) => [l.id, l])).values()].map(({ id, name }) => ({ id, name }))

/** Puts the fields of `input` that are there on the issue. A title can't be emptied. */
function apply(issue: Issue, input: Partial<IssueInput>, at: string): void {
  const { title, description, status, priority, locationId, robot, faultCodes } = input
  if (title?.trim()) issue.title = title.trim()
  if (description !== undefined) issue.description = description.trim()
  if (priority && TICKET_PRIORITIES.includes(priority)) issue.priority = priority
  if (locationId) issue.locationId = locationId
  if (robot !== undefined) issue.robot = robot.trim()
  if (faultCodes !== undefined) issue.faultCodes = faultCodes.trim()
  if (input.dumps) issue.dumps = links(input.dumps)
  if (input.analyses) issue.analyses = links(input.analyses)
  if (input.tickets) issue.tickets = links(input.tickets)
  if (status && status !== issue.status && ISSUE_STATUSES.includes(status)) {
    issue.status = status
    issue.history.push({ id: shortId() + shortId(), at, status })
  }
  issue.updatedAt = at
}

/** In the order they were added. */
export async function listIssues(): Promise<Issue[]> {
  return (await load()).issues
}

export function createIssue(input: IssueInput): Promise<Issue> {
  return change((s) => {
    if (!input.title.trim()) throw new Error(t('An issue needs a title.'))
    const at = nowIso()
    const issue: Issue = {
      id: shortId() + shortId(),
      number: s.next++,
      title: '',
      description: '',
      status: 'open',
      priority: 'P2',
      locationId: '',
      robot: '',
      faultCodes: '',
      dumps: [],
      analyses: [],
      tickets: [],
      history: [],
      createdAt: at,
      updatedAt: at
    }
    apply(issue, input, at)
    s.issues.push(issue)
    return issue
  })
}

export function updateIssue(id: string, patch: Partial<IssueInput>): Promise<Issue> {
  return change((s) => {
    const issue = find(s, id)
    apply(issue, patch, nowIso())
    return issue
  })
}

export function addIssueNote(id: string, text: string): Promise<Issue> {
  return change((s) => {
    const issue = find(s, id)
    const at = nowIso()
    if (text.trim()) {
      issue.history.push({ id: shortId() + shortId(), at, text: text.trim() })
      issue.updatedAt = at
    }
    return issue
  })
}

/** Deletes a note. Status changes stay in the history. */
export function deleteIssueNote(id: string, noteId: string): Promise<Issue> {
  return change((s) => {
    const issue = find(s, id)
    issue.history = issue.history.filter((h) => h.id !== noteId || h.text === undefined)
    return issue
  })
}

export function deleteIssue(id: string): Promise<void> {
  return change((s) => {
    s.issues = s.issues.filter((x) => x.id !== id)
  })
}

/** A location was deleted: its issues go to another one. */
export async function reassignLocation(fromId: string, toId: string): Promise<void> {
  if (!(await load()).issues.some((i) => i.locationId === fromId)) return
  await change((s) => {
    for (const i of s.issues) if (i.locationId === fromId) i.locationId = toId
  })
}
