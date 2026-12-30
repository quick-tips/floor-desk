import { type ReactNode, useState } from 'react'
import { ChevronRight, RotateCcw, Undo2 } from 'lucide-react'
import { createdEntry, issueBackAt, issueChanges, issueWithout } from '../../../shared/issues'
import type {
  Issue,
  IssueChange,
  IssueHistoryEntry,
  IssueStatus,
  TicketPriority
} from '../../../shared/types'
import { cx } from '../lib/cls'
import { formatDateTime, timeAgo } from '../lib/format'
import { t } from '../lib/i18n'
import {
  changeSummary,
  ISSUE_FIELD_LABELS,
  ISSUE_PRIORITY_COLORS,
  ISSUE_STATUS_COLORS,
  issueStatusLabel,
  shortEntryId
} from '../lib/issues'
import { Badge, Button } from './ui'

/**
 * An issue's history, like git's log: a line for every change, newest first, each recorded when it
 * was made. A click on one shows what was there before and after, and takes it back or goes back to
 * the issue as it was then; both are changes of their own.
 */
export function IssueHistory({
  issue,
  onRevert,
  onRestore
}: {
  issue: Issue
  onRevert: (entryId: string) => void
  onRestore: (entryId: string) => void
}): React.JSX.Element {
  const entries = [...issue.history].reverse()
  return (
    <div className="py-1.5">
      {entries.map((h, i) => (
        <Entry
          key={h.id}
          issue={issue}
          entry={h}
          first={i === 0}
          message={[
            h.reverts && t('Revert {id}', { id: shortEntryId(h.reverts) }),
            h.restores && t('Back to version {id}', { id: shortEntryId(h.restores) }),
            ...h.changes.map(changeSummary)
          ]
            .filter(Boolean)
            .join(' · ')}
          onRevert={() => onRevert(h.id)}
          onRestore={() => onRestore(h.id)}
        />
      ))}
      <Entry
        issue={issue}
        entry={createdEntry(issue)}
        first={entries.length === 0}
        last
        message={t('Issue created')}
        onRestore={() => onRestore(issue.id)}
      />
    </div>
  )
}

function Entry({
  issue,
  entry,
  first,
  last,
  message,
  onRevert,
  onRestore
}: {
  issue: Issue
  entry: IssueHistoryEntry
  first: boolean
  last?: boolean
  message: string
  /** Not for the start of the history. */
  onRevert?: () => void
  onRestore: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const status = entry.changes.find((c) => c.field === 'status')
  const canRevert = open && !!onRevert && issueChanges(issue, issueWithout(issue, entry)).length > 0
  const canRestore = open && issueChanges(issue, issueBackAt(issue, entry.id)).length > 0
  return (
    <div className="relative">
      {/* the line that joins the dots: from the first one down to the last */}
      {!(first && last) && (
        <span
          className={cx(
            'absolute left-[21.5px] w-px bg-black/[0.12]',
            first ? 'top-4' : 'top-0',
            last ? 'h-4' : 'bottom-0'
          )}
        />
      )}
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 py-1.5 pr-3 pl-4 text-left transition-colors hover:bg-black/[0.03]"
        onClick={() => setOpen(!open)}
      >
        <span
          className="relative h-3 w-3 shrink-0 rounded-full border-2 border-white bg-gray-400"
          style={
            status && 'to' in status
              ? { background: ISSUE_STATUS_COLORS[status.to as IssueStatus] }
              : undefined
          }
        />
        <span className="shrink-0 font-mono text-[11.5px] text-gray-400">
          {shortEntryId(entry.id)}
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-gray-900" title={message}>
          {message}
        </span>
        <span
          className="shrink-0 text-[11.5px] text-gray-400 tabular-nums"
          title={formatDateTime(entry.at)}
        >
          {timeAgo(entry.at)}
        </span>
        <ChevronRight
          size={13}
          className={cx('shrink-0 text-gray-400 transition-transform', open && 'rotate-90')}
        />
      </button>
      {open && (
        <div className="space-y-2 pt-1 pr-4 pb-3 pl-[38px] text-[12.5px] leading-relaxed">
          <p className="text-[11.5px] text-gray-500">{formatDateTime(entry.at)}</p>
          {entry.changes.map((c) => (
            <Change key={c.field} change={c} />
          ))}
          {(canRevert || canRestore) && (
            <div className="flex flex-wrap gap-2 pt-1">
              {canRevert && (
                <Button
                  size="sm"
                  icon={<Undo2 size={12} />}
                  title={t('Takes back only this change. What changed since then stays.')}
                  onClick={onRevert}
                >
                  {t('Revert this change')}
                </Button>
              )}
              {canRestore && (
                <Button
                  size="sm"
                  icon={<RotateCcw size={12} />}
                  title={t(
                    'Makes the issue as it was then, taking back everything that changed since. Notes stay.'
                  )}
                  onClick={onRestore}
                >
                  {t('Go back to this version')}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const oldCls = 'text-red-700/80 line-through decoration-red-700/40'
const newCls = 'text-emerald-700 no-underline'

/** What was there before a change and after it. */
function Change({ change: c }: { change: IssueChange }): React.JSX.Element {
  const label = <span className="text-gray-500">{t(ISSUE_FIELD_LABELS[c.field])}</span>

  if (c.field === 'notes') {
    const block = 'selectable flex max-h-60 overflow-y-auto px-2.5 py-1.5'
    const text = 'min-w-0 break-words whitespace-pre-wrap'
    return (
      <div className="space-y-1">
        {label}
        <div className="overflow-hidden rounded-[7px] border border-black/[0.08]">
          {c.removed.map((n) => (
            <div key={n.id} className={cx(block, 'bg-red-500/[0.06] text-red-700')}>
              <span className="w-4 shrink-0">−</span>
              <span className={text}>{n.text}</span>
            </div>
          ))}
          {c.added.map((n) => (
            <div key={n.id} className={cx(block, 'bg-emerald-500/[0.08] text-emerald-700')}>
              <span className="w-4 shrink-0">+</span>
              <span className={text}>{n.text}</span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!('from' in c)) {
    return (
      <div className="selectable flex gap-2">
        <span className="shrink-0">{label}</span>
        <div className="min-w-0 break-words">
          {c.removed.map((l) => (
            <del key={l.id} className={cx('block', oldCls)}>
              − {l.name}
            </del>
          ))}
          {c.added.map((l) => (
            <ins key={l.id} className={cx('block', newCls)}>
              + {l.name}
            </ins>
          ))}
        </div>
      </div>
    )
  }

  const value = (v: string, cls: string): ReactNode => {
    if (!v) return <span className="text-gray-400">—</span>
    if (c.field === 'status') {
      const status = v as IssueStatus
      return <Badge color={ISSUE_STATUS_COLORS[status]}>{issueStatusLabel(status)}</Badge>
    }
    if (c.field === 'priority') {
      return <Badge color={ISSUE_PRIORITY_COLORS[v as TicketPriority]}>{v}</Badge>
    }
    return <span className={cls}>{v}</span>
  }
  return (
    <div className="selectable min-w-0 break-words">
      {label}{' '}
      {c.from && (
        <>
          {value(c.from, oldCls)} <span className="text-gray-400">→</span>{' '}
        </>
      )}
      {value(c.to, newCls)}
    </div>
  )
}
