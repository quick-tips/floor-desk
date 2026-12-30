// An issue's history, for the main process (which records every change, and reverts them) and the
// Issues page (which shows them). It works like git's: an entry has only what changed, and a version
// is the issue as it is now with the entries since then taken back.

import type { Issue, IssueChange, IssueHistoryEntry, IssueLinkField, IssueTextField } from './types'

const TEXT_FIELDS: readonly IssueTextField[] = ['title', 'status', 'priority', 'robot']
export const ISSUE_LINK_FIELDS: readonly IssueLinkField[] = ['dumps', 'analyses', 'tickets']
const LIST_FIELDS = [...ISSUE_LINK_FIELDS, 'notes'] as const

/** What the history follows of an issue. */
export type IssueFields = Pick<Issue, IssueTextField | IssueLinkField | 'notes'>

interface Listed {
  id: string
}
const notIn = (all: Listed[], others: Listed[]): Listed[] =>
  all.filter((x) => !others.some((o) => o.id === x.id))

export function issueChanges(from: IssueFields, to: IssueFields): IssueChange[] {
  const changes: IssueChange[] = []
  for (const field of TEXT_FIELDS) {
    if (from[field] !== to[field]) changes.push({ field, from: from[field], to: to[field] })
  }
  for (const field of LIST_FIELDS) {
    const added = notIn(to[field], from[field])
    const removed = notIn(from[field], to[field])
    if (added.length || removed.length) changes.push({ field, added, removed } as IssueChange)
  }
  return changes
}

/** `fields` with `changes` taken back: only the links and notes they added or removed, not others. */
function takenBack(fields: IssueFields, changes: IssueChange[]): IssueFields {
  const out: IssueFields = { ...fields }
  const set = (field: string, value: unknown): void => void Object.assign(out, { [field]: value })
  for (const c of changes) {
    if ('from' in c) set(c.field, c.from)
    else set(c.field, [...notIn(out[c.field], c.added), ...notIn(c.removed, out[c.field])])
  }
  return out
}

const fieldsOf = (i: Issue): IssueFields => ({
  title: i.title,
  status: i.status,
  priority: i.priority,
  robot: i.robot,
  dumps: i.dumps,
  analyses: i.analyses,
  tickets: i.tickets,
  notes: i.notes
})

/** The issue without one entry's changes, whatever changed since. */
export const issueWithout = (issue: Issue, entry: IssueHistoryEntry): IssueFields =>
  takenBack(fieldsOf(issue), entry.changes)

/** The issue as an entry left it; with the issue's own id, as it was created. */
function versionAt(issue: Issue, entryId: string): IssueFields {
  const at = issue.history.findIndex((h) => h.id === entryId)
  return issue.history
    .slice(at + 1)
    .reduceRight((fields, h) => takenBack(fields, h.changes), fieldsOf(issue))
}

/** What going back to that version makes of the issue: its notes stay, they are what happened. */
export const issueBackAt = (issue: Issue, entryId: string): IssueFields => ({
  ...versionAt(issue, entryId),
  notes: issue.notes
})

/** The start of the history, where everything the issue had is new. It isn't kept as an entry. */
export function createdEntry(issue: Issue): IssueHistoryEntry {
  const first = versionAt(issue, issue.id)
  const changes: IssueChange[] = []
  for (const field of TEXT_FIELDS) {
    if (first[field]) changes.push({ field, from: '', to: first[field] })
  }
  for (const field of LIST_FIELDS) {
    if (first[field].length)
      changes.push({ field, added: first[field], removed: [] } as unknown as IssueChange)
  }
  return { id: issue.id, at: issue.createdAt, changes }
}
