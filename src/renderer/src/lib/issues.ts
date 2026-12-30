import type {
  Dump,
  Issue,
  IssueChange,
  IssueInput,
  IssueStatus,
  TicketPriority
} from '../../../shared/types'
import { t, tl } from './i18n'

export const ISSUE_STATUS_COLORS: Record<IssueStatus, string> = {
  submitted: '#007aff',
  working: '#ff9f0a',
  waitingParts: '#af52de',
  partsReady: '#0091a8',
  resolved: '#30a46c'
}

const STATUS_LABELS: Record<IssueStatus, string> = {
  submitted: tl('Submitted'),
  working: tl('Working on it'),
  waitingParts: tl('Waiting for parts'),
  partsReady: tl('Parts ready to install'),
  resolved: tl('Resolved')
}

export const issueStatusLabel = (status: IssueStatus): string => t(STATUS_LABELS[status])

/** What a change was of, as the history names it. Shown with t(). */
export const ISSUE_FIELD_LABELS: Record<IssueChange['field'], string> = {
  title: tl('Title'),
  status: tl('Status'),
  priority: tl('Priority'),
  robot: tl('Robot or equipment'),
  dumps: tl('Log dump'),
  analyses: tl('Analysis'),
  tickets: tl('Ticket'),
  notes: tl('Note')
}

/** One line on what a change did, as the message of its commit. */
export function changeSummary(c: IssueChange): string {
  const field = t(ISSUE_FIELD_LABELS[c.field])
  if (c.field === 'notes') {
    const line = (text: string): string => text.split('\n')[0]
    return [
      ...c.removed.map((n) => t('Note deleted: {text}', { text: line(n.text) })),
      ...c.added.map((n) => t('Note added: {text}', { text: line(n.text) }))
    ].join(' · ')
  }
  if (!('from' in c)) {
    return [
      ...c.removed.map((l) => t('{field} unlinked: {name}', { field, name: l.name })),
      ...c.added.map((l) => t('{field} linked: {name}', { field, name: l.name }))
    ].join(' · ')
  }
  const value = (v: string): string =>
    (c.field === 'status' && v ? issueStatusLabel(v as IssueStatus) : v) || '—'
  return t('{field}: {from} → {to}', { field, from: value(c.from), to: value(c.to) })
}

/** What an entry is named by in the history, as short as git's. */
export const shortEntryId = (id: string): string => id.slice(0, 7)

/** Shown with t(). */
export const ISSUE_PRIORITY_LABELS: Record<TicketPriority, string> = {
  P0: tl('P0 - Urgent'),
  P1: tl('P1 - High'),
  P2: tl('P2 - Normal'),
  P3: tl('P3 - Low')
}

export const ISSUE_PRIORITY_COLORS: Record<TicketPriority, string> = {
  P0: '#ff3b30',
  P1: '#ff9f0a',
  P2: '#007aff',
  P3: '#8e8e93'
}

/** What is left to solve first, the most urgent on top; then whatever changed last. */
export const byUrgency = (a: Issue, b: Issue): number =>
  Number(a.status === 'resolved') - Number(b.status === 'resolved') ||
  (a.status === 'resolved' ? 0 : a.priority.localeCompare(b.priority)) ||
  b.updatedAt.localeCompare(a.updatedAt)

/** What a new issue about a dump starts with. */
export const issueAboutDump = (d: Dump): Partial<IssueInput> => ({
  locationId: d.locationId,
  robot: d.robot.robotCode ?? d.ip ?? '',
  dumps: [{ id: d.id, name: d.name }]
})
