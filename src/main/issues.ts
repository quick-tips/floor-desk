// The Issues page's list: problems at a location followed until they are solved, kept in
// data/issues.json. An issue names the dumps, analyses and tickets it is about, and goes on naming
// them after they are deleted. Every change of it is added to its history by itself, with what was
// there before, so that it can be put back (shared/issues.ts).

import { promises as fsp } from 'fs'
import { join } from 'path'
import { t } from '../shared/i18n'
import {
  ISSUE_LINK_FIELDS,
  issueBackAt,
  issueChanges,
  type IssueFields,
  issueWithout
} from '../shared/issues'
import {
  type Issue,
  ISSUE_STATUSES,
  type IssueChange,
  type IssueHistoryEntry,
  type IssueInput,
  type IssueLink,
  type IssueNote,
  type IssuePatch,
  type IssueStatus,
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

/** What the first version of the list called them. */
const OLD_STATUSES: Record<string, IssueStatus> = {
  open: 'submitted',
  progress: 'working',
  waiting: 'waitingParts'
}
const statusNow = (s: string): IssueStatus => OLD_STATUSES[s] ?? (s as IssueStatus)

/** What the first versions had: a description, and statuses and notes kept in the history. */
type OldIssue = Issue & { description?: string }
type OldChange = IssueChange | { field: 'description'; from: string; to: string }
type OldEntry = Omit<IssueHistoryEntry, 'changes'> & {
  changes?: OldChange[]
  status?: string
  text?: string
}

/**
 * An issue as it was saved, in today's form. A description becomes a note, in the history too:
 * each text it had is a note that took the place of the one before.
 */
function upgraded({ description = '', ...saved }: OldIssue): Issue {
  const old: OldEntry[] = saved.history
  let texts = 0
  const asNote = (at: string, text: string): IssueNote[] =>
    text ? [{ id: `${saved.id}-${texts++}`, at, text }] : []
  const edits = old.flatMap((h) => h.changes ?? []).filter((c) => c.field === 'description')
  let described = asNote(saved.createdAt, edits[0]?.from ?? description)

  let status: IssueStatus = 'submitted'
  const notes: IssueNote[] = [...(saved.notes ?? [])]
  const history = old.map(({ status: to, text, changes = [], ...entry }): IssueHistoryEntry => {
    if (text !== undefined) {
      const note = { id: entry.id, at: entry.at, text }
      notes.push(note)
      return { ...entry, changes: [{ field: 'notes', added: [note], removed: [] }] }
    }
    if (to) {
      const from = status
      status = statusNow(to)
      return { ...entry, changes: [{ field: 'status', from, to: status }] }
    }
    return {
      ...entry,
      changes: changes.map((c): IssueChange => {
        if (c.field !== 'description') return c
        const removed = described
        described = asNote(entry.at, c.to)
        return { field: 'notes', added: described, removed }
      })
    }
  })
  return {
    ...saved,
    status: statusNow(saved.status),
    tickets: saved.tickets ?? [],
    notes: [...notes, ...described],
    history
  }
}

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
  return (cache = { next: Math.max(saved.next ?? 1, last + 1), issues: saved.issues.map(upgraded) })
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

/** The fields that are there, tidied; not one that can't be: an empty title, an unknown status. */
function clean(input: IssuePatch): IssuePatch {
  const out: IssuePatch = {}
  if (input.title?.trim()) out.title = input.title.trim()
  if (input.robot !== undefined) out.robot = input.robot.trim()
  if (input.status && ISSUE_STATUSES.includes(input.status)) out.status = input.status
  if (input.priority && TICKET_PRIORITIES.includes(input.priority)) out.priority = input.priority
  for (const field of ISSUE_LINK_FIELDS) {
    const all = input[field]
    if (all) out[field] = links(all)
  }
  return out
}

/** Changes an issue and adds to its history what changed, if anything did. */
function apply(
  issue: Issue,
  to: Partial<IssueFields>,
  why: Pick<IssueHistoryEntry, 'reverts' | 'restores'> = {}
): void {
  const changes = issueChanges(issue, { ...issue, ...to })
  if (!changes.length) return
  const at = nowIso()
  Object.assign(issue, to, { updatedAt: at })
  issue.history.push({ id: shortId() + shortId(), at, changes, ...why })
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
      status: 'submitted',
      priority: 'P2',
      robot: '',
      dumps: [],
      analyses: [],
      tickets: [],
      ...clean(input),
      locationId: input.locationId,
      notes: [],
      history: [],
      createdAt: at,
      updatedAt: at
    }
    s.issues.push(issue)
    return issue
  })
}

/** Changes an issue with `fn`, which is given it. */
const changeIssue = (id: string, fn: (issue: Issue) => void): Promise<Issue> =>
  change((s) => {
    const issue = find(s, id)
    fn(issue)
    return issue
  })

export const updateIssue = (id: string, patch: IssuePatch): Promise<Issue> =>
  changeIssue(id, (issue) => apply(issue, clean(patch)))

/** Puts back what a history entry changed. That is a change too, which can be reverted in turn. */
export const revertIssueChange = (id: string, entryId: string): Promise<Issue> =>
  changeIssue(id, (issue) => {
    const entry = issue.history.find((h) => h.id === entryId)
    if (entry) apply(issue, issueWithout(issue, entry), { reverts: entryId })
  })

/** Makes an issue as a history entry left it, or, with its own id, as it was created. */
export const restoreIssueVersion = (id: string, entryId: string): Promise<Issue> =>
  changeIssue(id, (issue) => {
    if (entryId === id || issue.history.some((h) => h.id === entryId))
      apply(issue, issueBackAt(issue, entryId), { restores: entryId })
  })

export const addIssueNote = (id: string, text: string): Promise<Issue> =>
  changeIssue(id, (issue) => {
    const note = { id: shortId() + shortId(), at: nowIso(), text: text.trim() }
    if (note.text) apply(issue, { notes: [...issue.notes, note] })
  })

/** Deletes a note. The history still has it, and can put it back. */
export const deleteIssueNote = (id: string, noteId: string): Promise<Issue> =>
  changeIssue(id, (issue) => apply(issue, { notes: issue.notes.filter((n) => n.id !== noteId) }))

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
