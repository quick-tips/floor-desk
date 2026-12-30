import type { Dump, Issue, IssueInput, IssueStatus, TicketPriority } from '../../../shared/types'
import { t, tc, tl } from './i18n'

export const ISSUE_STATUS_COLORS: Record<IssueStatus, string> = {
  open: '#007aff',
  progress: '#ff9f0a',
  waiting: '#af52de',
  resolved: '#30a46c'
}

export function issueStatusLabel(status: IssueStatus): string {
  switch (status) {
    case 'open':
      return tc('issue', 'Open')
    case 'progress':
      return t('In progress')
    case 'waiting':
      return t('Waiting')
    case 'resolved':
      return t('Resolved')
  }
}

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
