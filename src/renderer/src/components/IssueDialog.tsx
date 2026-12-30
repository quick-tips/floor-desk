import { useState } from 'react'
import { Plus } from 'lucide-react'
import {
  type Issue,
  type IssueInput,
  TICKET_PRIORITIES,
  type TicketPriority
} from '../../../shared/types'
import { cx, inputCls } from '../lib/cls'
import { formatDateTime, ipcError } from '../lib/format'
import { activeLocationOf, api, useSettings } from '../lib/hooks'
import { t } from '../lib/i18n'
import {
  ISSUE_PRIORITY_COLORS,
  ISSUE_PRIORITY_LABELS,
  ISSUE_STATUS_COLORS,
  issueStatusLabel
} from '../lib/issues'
import { useNav } from '../lib/nav'
import { Badge, Button, Field, FooterError, Modal } from './ui'

/**
 * New issue, filled in with what is known where it is opened. It is at the location of what it is
 * about, else at the active one; which one is asked only while all locations are shown. Opens the
 * issue it creates.
 */
export function NewIssueDialog({
  prefill,
  onClose
}: {
  prefill?: Partial<IssueInput>
  onClose: () => void
}): React.JSX.Element {
  const settings = useSettings()
  const { go } = useNav()
  const [form, setForm] = useState<IssueInput>({
    title: '',
    status: 'submitted',
    priority: 'P2',
    locationId: '',
    robot: '',
    dumps: [],
    analyses: [],
    tickets: [],
    ...prefill
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const locations = settings?.locations ?? []
  const known =
    locations.find((l) => l.id === prefill?.locationId) ??
    activeLocationOf(settings) ??
    (locations.length === 1 ? locations[0] : undefined)
  const locationId = known?.id ?? form.locationId
  const update = (patch: Partial<IssueInput>): void => setForm((f) => ({ ...f, ...patch }))
  const ready = !!form.title.trim() && !!locationId && !busy

  const create = async (): Promise<void> => {
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      const issue = await api.createIssue({ ...form, locationId })
      onClose()
      go({ page: 'issues', issueId: issue.id })
    } catch (e) {
      setError(ipcError(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('New issue')}
      onClose={onClose}
      footer={
        <>
          {error && <FooterError>{error}</FooterError>}
          <Button variant="secondary" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            variant="primary"
            icon={<Plus size={13} />}
            disabled={!ready}
            onClick={() => void create()}
          >
            {t('Create issue')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('Title')}>
          <input
            autoFocus
            className={inputCls}
            value={form.title}
            placeholder={t('What is wrong, in a few words')}
            onChange={(e) => update({ title: e.target.value })}
            onKeyDown={(e) => {
              // an Enter that picks a word in an input method (Chinese, Japanese…) doesn't create it
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) void create()
            }}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <IssuePriorityField value={form.priority} onChange={(priority) => update({ priority })} />
          <Field label={t('Robot or equipment')}>
            <input
              className={inputCls}
              value={form.robot}
              placeholder={t('Robot code, IP, workstation…')}
              onChange={(e) => update({ robot: e.target.value })}
            />
          </Field>
          {settings && !known && (
            <Field label={t('Location')}>
              <select
                className={inputCls}
                value={locationId}
                onChange={(e) => update({ locationId: e.target.value })}
              >
                <option value="" disabled>
                  {t('Choose…')}
                </option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        {form.dumps.length + form.analyses.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-gray-500">
            {t('Linked to')}
            {[...form.analyses, ...form.dumps].map((l) => (
              <Badge key={l.id}>{l.name}</Badge>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

export function IssuePriorityField({
  value,
  onChange
}: {
  value: TicketPriority
  onChange: (priority: TicketPriority) => void
}): React.JSX.Element {
  return (
    <Field label={t('Priority')}>
      <select
        className={inputCls}
        value={value}
        onChange={(e) => onChange(e.target.value as TicketPriority)}
      >
        {[...TICKET_PRIORITIES].reverse().map((p) => (
          <option key={p} value={p}>
            {t(ISSUE_PRIORITY_LABELS[p])}
          </option>
        ))}
      </select>
    </Field>
  )
}

/** An issue's or a ticket's priority; nothing for a ticket that has none. */
export function PriorityBadge({
  priority,
  className
}: {
  priority: string
  className?: string
}): React.JSX.Element | null {
  if (!priority) return null
  return (
    <Badge color={ISSUE_PRIORITY_COLORS[priority as TicketPriority]} className={className}>
      {priority}
    </Badge>
  )
}

export function IssueStatusDot({ status }: { status: Issue['status'] }): React.JSX.Element {
  return (
    <span
      className="inline-block h-2 w-2 shrink-0 rounded-full"
      style={{ background: ISSUE_STATUS_COLORS[status] }}
      title={issueStatusLabel(status)}
    />
  )
}

/** The issues about something, each with where it stands; a click opens it. */
export function IssueChips({
  issues,
  className
}: {
  issues: Issue[]
  className?: string
}): React.JSX.Element | null {
  const { go } = useNav()
  if (!issues.length) return null
  return (
    <div className={cx('flex flex-wrap items-center gap-1.5 text-[12px]', className)}>
      {issues.map((i) => (
        <button
          key={i.id}
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-black/[0.08] bg-white py-0.5 pr-1 pl-2 text-gray-700 transition-colors hover:border-brand-500/40 hover:text-brand-700"
          title={`${i.title}\n${t('Changed {when}', { when: formatDateTime(i.updatedAt) })}`}
          onClick={() => go({ page: 'issues', issueId: i.id })}
        >
          <span className="shrink-0 tabular-nums">#{i.number}</span>
          <span className="max-w-64 truncate">{i.title}</span>
          <Badge color={ISSUE_STATUS_COLORS[i.status]} className="shrink-0">
            {issueStatusLabel(i.status)}
          </Badge>
        </button>
      ))}
    </div>
  )
}
