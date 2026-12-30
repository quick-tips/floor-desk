import { type ReactNode, useEffect, useState } from 'react'
import { CircleDot, FolderTree, Plus, ScrollText, Ticket, Trash2, X } from 'lucide-react'
import {
  ALL_LOCATIONS,
  type Issue,
  ISSUE_STATUSES,
  type IssueInput,
  type IssueLink,
  type Location,
  TICKET_PRIORITIES,
  type TicketPriority
} from '../../../shared/types'
import { IssueStatusDot, NewIssueDialog } from '../components/IssueDialog'
import { usePaneWidth } from '../components/PaneResizer'
import { TicketChips } from '../components/TicketDialog'
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  Field,
  SearchBox,
  SegmentedControl,
  SettingsCard
} from '../components/ui'
import { cx, inputBase, inputCls, rowCls } from '../lib/cls'
import { formatDate, formatDateTime, ipcError, timeAgo } from '../lib/format'
import {
  activeLocationOf,
  api,
  useAnalyses,
  useIssues,
  useLibrary,
  useSettings
} from '../lib/hooks'
import { t, tc } from '../lib/i18n'
import {
  byUrgency,
  ISSUE_PRIORITY_COLORS,
  ISSUE_PRIORITY_LABELS,
  ISSUE_STATUS_COLORS,
  issueStatusLabel
} from '../lib/issues'
import { useNav } from '../lib/nav'
import { storeOf, useStored } from '../lib/store'
import { loadTickets, ticketLists, ticketStatus } from '../lib/tickets'

type Show = 'unresolved' | 'resolved' | 'all'

/** Notes being written, by issue: still there after a look at another issue or page. */
const noteDrafts = storeOf('')

export default function IssuesPage({ issueId }: { issueId?: string }): React.JSX.Element {
  const [issues, loaded] = useIssues()
  const settings = useSettings()
  const { go } = useNav()
  const [q, setQ] = useState('')
  const [show, setShow] = useState<Show>('unresolved')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')
  const list = usePaneWidth('issues', { def: 340, min: 260, max: 560 })

  // the list stays empty when it can't be read: say why
  useEffect(() => {
    api.listIssues().catch((e) => setError(ipcError(e)))
  }, [])

  const locations = settings?.locations ?? []
  const activeLoc = activeLocationOf(settings)
  const showLocBadge = !activeLoc && locations.length > 1
  const locName = (i: Issue): string => locations.find((l) => l.id === i.locationId)?.name ?? ''

  const here = activeLoc ? issues.filter((i) => i.locationId === activeLoc.id) : issues
  const resolved = here.filter((i) => i.status === 'resolved').length
  const needle = q.trim().toLowerCase()
  const shown = here
    .filter((i) => show === 'all' || (i.status === 'resolved') === (show === 'resolved'))
    .filter(
      (i) =>
        !needle ||
        [
          `#${i.number}`,
          i.title,
          i.description,
          i.robot,
          i.faultCodes,
          locName(i),
          ...[...i.dumps, ...i.analyses, ...i.tickets].map((l) => l.name),
          ...i.history.map((h) => h.text ?? '')
        ].some((s) => s.toLowerCase().includes(needle))
    )
    .sort(byUrgency)
  // from every location's: the open one stays open when it is moved to another
  const selected = issues.find((i) => i.id === issueId)

  return (
    <div className="flex h-full bg-canvas">
      {creating && <NewIssueDialog onClose={() => setCreating(false)} />}
      <section
        style={{ width: list.width }}
        className="relative flex shrink-0 flex-col border-r border-black/[0.08] bg-canvas"
      >
        <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
              {t('Issues')}
            </h1>
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={13} />}
              onClick={() => setCreating(true)}
            >
              {t('New issue')}
            </Button>
          </div>
          <SearchBox placeholder={t('Search…')} value={q} onChange={(e) => setQ(e.target.value)} />
          <SegmentedControl
            size="sm"
            value={show}
            onChange={setShow}
            ariaLabel={t('Issues to list')}
            options={[
              {
                value: 'unresolved',
                label: <Count label={t('Unresolved')} n={here.length - resolved} />
              },
              { value: 'resolved', label: <Count label={t('Resolved')} n={resolved} /> },
              { value: 'all', label: <Count label={tc('issue', 'All')} n={here.length} /> }
            ]}
          />
        </header>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {error && <ErrorNote className="rounded-[9px]">{error}</ErrorNote>}
          {loaded && shown.length === 0 && (
            <div className="space-y-2 p-3 text-[13px] leading-relaxed text-gray-500">
              <p>
                {here.length > 0
                  ? t('No issue matches.')
                  : activeLoc && locations.length > 1
                    ? t('No issues in {name} yet.', { name: activeLoc.name })
                    : t('No issues yet.')}
              </p>
              {here.length === 0 && issues.length > 0 && (
                <button
                  className="text-[12px] font-medium text-brand-600 hover:underline"
                  onClick={() => void api.setActiveLocation(ALL_LOCATIONS)}
                >
                  {t('Show the issues of all locations ({n})', { n: issues.length })}
                </button>
              )}
            </div>
          )}
          {shown.map((i) => {
            const isSelected = i.id === issueId
            return (
              <button
                key={i.id}
                onClick={() => go({ page: 'issues', issueId: i.id })}
                className={cx(
                  'block w-full rounded-[9px] px-3 py-2.5 text-left transition-colors',
                  rowCls(isSelected)
                )}
              >
                <div className="flex items-center gap-2">
                  <IssueStatusDot status={i.status} />
                  <span
                    className={cx(
                      'flex-1 truncate text-[13px]',
                      isSelected ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
                    )}
                  >
                    {i.title}
                  </span>
                  <Badge
                    color={ISSUE_PRIORITY_COLORS[i.priority]}
                    className="shrink-0 py-0 text-[10px]"
                  >
                    {i.priority}
                  </Badge>
                </div>
                <div className="mt-1 flex items-center gap-2 pl-4 text-[11.5px] text-gray-500">
                  <span className="truncate">
                    <span className="tabular-nums">#{i.number}</span>
                    {i.robot && ` · ${i.robot}`}
                  </span>
                  {showLocBadge && locName(i) && (
                    <Badge className="shrink-0 py-0 text-[10px]">{locName(i)}</Badge>
                  )}
                  <span
                    className="ml-auto shrink-0 text-gray-400 tabular-nums"
                    title={t('Changed {when}', { when: formatDateTime(i.updatedAt) })}
                  >
                    {timeAgo(i.updatedAt)}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
        {list.handle}
      </section>
      <section className="min-w-0 flex-1 overflow-y-auto bg-canvas">
        {selected ? (
          <IssueView key={selected.id} issue={selected} locations={locations} />
        ) : (
          <Empty icon={<CircleDot size={30} strokeWidth={1.6} />} title={t('Pick an issue')}>
            {t(
              'Or create one here, from a log dump or from an analysis, to follow a problem until it is solved.'
            )}
          </Empty>
        )}
      </section>
    </div>
  )
}

function Count({ label, n }: { label: string; n: number }): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      <span className="text-gray-400 tabular-nums">{n}</span>
    </span>
  )
}

function IssueView({
  issue,
  locations
}: {
  issue: Issue
  locations: Location[]
}): React.JSX.Element {
  const { go } = useNav()
  const [analyses] = useAnalyses()
  const [lib] = useLibrary()
  const note = useStored(noteDrafts, issue.id)
  const [error, setError] = useState('')

  /** Resolves with whether it worked; what went wrong is shown on top. */
  const run = async (action: Promise<unknown>): Promise<boolean> => {
    try {
      await action
      setError('')
      return true
    } catch (e) {
      setError(ipcError(e))
      return false
    }
  }
  const save = (patch: Partial<IssueInput>): void => void run(api.updateIssue(issue.id, patch))

  const addNote = async (): Promise<void> => {
    if (note.trim() && (await run(api.addIssueNote(issue.id, note)))) noteDrafts.set(issue.id, '')
  }

  const dumpLocs = new Map(lib.dumps.map((d) => [d.id, d.locationId]))
  const linkedAnalyses = analyses.filter((a) => issue.analyses.some((l) => l.id === a.id))
  /** Tickets linked by hand, each on a line of its own; the rest came with an analysis. */
  const byHand = new Set(issue.tickets.map((l) => l.id))
  const withTickets = linkedAnalyses.filter((a) =>
    a.tickets?.some((k) => !byHand.has(String(k.ticketId)))
  )
  const submitted = new Set(
    linkedAnalyses.flatMap((a) => (a.tickets ?? []).map((k) => String(k.ticketId)))
  )

  // the site's tickets, to link one and to say where the linked ones stand
  const hasProject = !!locations.find((l) => l.id === issue.locationId)?.vosProjectCode
  const site = useStored(ticketLists, issue.locationId)
  const siteTickets = site.data ?? []
  useEffect(() => {
    if (hasProject) void loadTickets(issue.locationId)
  }, [hasProject, issue.locationId])

  return (
    <div className="flex min-h-full flex-col">
      <header className="app-drag sticky top-0 z-10 flex min-h-[56px] flex-wrap items-center gap-3 border-b border-black/[0.08] bg-canvas/85 px-6 py-2.5 backdrop-blur-xl">
        <span className="text-[15px] font-semibold text-gray-400 tabular-nums">
          #{issue.number}
        </span>
        <SavedText
          required
          ariaLabel={t('Title')}
          className="min-w-44 flex-1 text-[15px] font-semibold"
          value={issue.title}
          onSave={(title) => save({ title })}
        />
        <SegmentedControl
          size="sm"
          value={issue.status}
          onChange={(status) => save({ status })}
          ariaLabel={t('Status')}
          options={ISSUE_STATUSES.map((s) => ({
            value: s,
            icon: <IssueStatusDot status={s} />,
            label: issueStatusLabel(s)
          }))}
        />
        <Button
          size="sm"
          variant="ghost"
          className="text-gray-500 hover:text-red-600"
          icon={<Trash2 size={14} />}
          title={t('Delete issue')}
          onClick={async () => {
            const ok = await api.confirm(
              t('Delete "{title}"?', { title: issue.title }),
              t('Its notes and history are deleted. Linked log dumps and analyses stay.'),
              t('Delete')
            )
            if (ok && (await run(api.deleteIssue(issue.id)))) go({ page: 'issues' })
          }}
        />
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        {error && (
          <ErrorNote large className="rounded-[10px]">
            {error}
          </ErrorNote>
        )}

        <SettingsCard title={t('Details')}>
          <div className="grid grid-cols-2 gap-4 p-4">
            <Field label={t('Priority')}>
              <select
                className={inputCls}
                value={issue.priority}
                onChange={(e) => save({ priority: e.target.value as TicketPriority })}
              >
                {[...TICKET_PRIORITIES].reverse().map((p) => (
                  <option key={p} value={p}>
                    {t(ISSUE_PRIORITY_LABELS[p])}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('Robot or equipment')}>
              <SavedText
                className="w-full"
                value={issue.robot}
                placeholder={t('Robot code, IP, workstation…')}
                onSave={(robot) => save({ robot })}
              />
            </Field>
            <Field label={t('Fault codes')}>
              <SavedText
                className="w-full font-mono"
                value={issue.faultCodes}
                onSave={(faultCodes) => save({ faultCodes })}
              />
            </Field>
            <Field label={t('Location')}>
              <select
                className={inputCls}
                value={issue.locationId}
                disabled={locations.length <= 1}
                onChange={(e) => save({ locationId: e.target.value })}
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="p-4">
            <Field label={t('Description')}>
              <SavedText
                multiline
                className="h-28 w-full resize-y leading-relaxed"
                value={issue.description}
                onSave={(description) => save({ description })}
              />
            </Field>
          </div>
        </SettingsCard>

        <SettingsCard
          title={t('Linked')}
          description={t('Tickets submitted from a linked analysis show here too.')}
        >
          <Links
            icon={<ScrollText size={14} />}
            links={issue.analyses}
            options={analyses
              .filter(
                (a) =>
                  (a.locationId ?? dumpLocs.get(a.dumpId) ?? locations[0]?.id) === issue.locationId
              )
              .map((a) => ({
                id: a.id,
                name: a.title,
                note: `${a.dumpName} · ${formatDate(a.createdAt)}`
              }))}
            existing={new Map(analyses.map((a) => [a.id, a.title]))}
            addLabel={t('Link an analysis…')}
            onOpen={(id) => go({ page: 'analyses', analysisId: id })}
            onChange={(links) => save({ analyses: links })}
          />
          <Links
            icon={<FolderTree size={14} />}
            links={issue.dumps}
            options={lib.dumps
              .filter((d) => d.locationId === issue.locationId)
              .map((d) => ({ id: d.id, name: d.name, note: d.robot.robotCode }))}
            existing={new Map(lib.dumps.map((d) => [d.id, d.name]))}
            addLabel={t('Link a log dump…')}
            onOpen={(id) => go({ page: 'logs', dumpId: id })}
            onChange={(links) => save({ dumps: links })}
          />
          {(hasProject || issue.tickets.length > 0) && (
            <Links
              icon={<Ticket size={14} />}
              links={issue.tickets}
              options={siteTickets
                .filter((k) => !submitted.has(String(k.ticketId)))
                .map((k) => ({
                  id: String(k.ticketId),
                  name: k.title,
                  note: [ticketStatus(k.status).label, k.createdAt && formatDate(k.createdAt)]
                    .filter(Boolean)
                    .join(' · ')
                }))}
              // one that isn't listed may only be out of reach: it opens all the same
              existing={
                new Map([
                  ...issue.tickets.map((l): [string, string] => [l.id, l.name]),
                  ...siteTickets.map((k): [string, string] => [String(k.ticketId), k.title])
                ])
              }
              badge={(id) => {
                const k = siteTickets.find((x) => String(x.ticketId) === id)
                if (!k) return null
                const { label, color } = ticketStatus(k.status)
                return (
                  <Badge color={color} className="shrink-0">
                    {label}
                  </Badge>
                )
              }}
              addLabel={
                site.loading && !site.data ? t('Loading tickets from VOS…') : t('Link a ticket…')
              }
              hint={hasProject ? site.error : undefined}
              onOpen={(id) => go({ page: 'tickets', ticketId: Number(id) })}
              onChange={(links) => save({ tickets: links })}
            />
          )}
          {withTickets.length > 0 && (
            <div className="space-y-2 p-4">
              {withTickets.map((a) => (
                <TicketChips key={a.id} meta={a} />
              ))}
            </div>
          )}
        </SettingsCard>

        <SettingsCard title={t('History')}>
          <div className="space-y-2 p-4">
            <textarea
              aria-label={t('New note')}
              className={cx(inputCls, 'h-16 resize-y leading-relaxed')}
              placeholder={t('What was found, tried or agreed (Ctrl+Enter to add)')}
              value={note}
              onChange={(e) => noteDrafts.set(issue.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void addNote()
              }}
            />
            <div className="flex justify-end">
              <Button
                size="sm"
                icon={<Plus size={12} />}
                disabled={!note.trim()}
                onClick={() => void addNote()}
              >
                {t('Add note')}
              </Button>
            </div>
          </div>
          {[...issue.history].reverse().map((h) => (
            <HistoryRow key={h.id} at={h.at}>
              {h.status ? (
                <Badge color={ISSUE_STATUS_COLORS[h.status]}>{issueStatusLabel(h.status)}</Badge>
              ) : (
                <>
                  <p className="selectable min-w-0 flex-1 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-gray-900">
                    {h.text}
                  </p>
                  <RemoveButton
                    title={t('Delete note')}
                    onClick={async () => {
                      const ok = await api.confirm(t('Delete this note?'), h.text, t('Delete'))
                      if (ok) await run(api.deleteIssueNote(issue.id, h.id))
                    }}
                  />
                </>
              )}
            </HistoryRow>
          ))}
          <HistoryRow at={issue.createdAt}>
            <span className="text-[12.5px] text-gray-500">{t('Issue created')}</span>
          </HistoryRow>
        </SettingsCard>
      </div>
    </div>
  )
}

function HistoryRow({ at, children }: { at: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-start gap-3 px-4 py-2.5">
      <span
        className="w-40 shrink-0 pt-0.5 text-[11.5px] text-gray-400 tabular-nums"
        title={timeAgo(at)}
      >
        {formatDateTime(at)}
      </span>
      {children}
    </div>
  )
}

function RemoveButton({
  title,
  onClick
}: {
  title: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      className="shrink-0 rounded-md p-1 text-gray-400 transition-colors hover:bg-black/[0.05] hover:text-gray-800"
      onClick={onClick}
    >
      <X size={13} />
    </button>
  )
}

/** The dumps, analyses or tickets an issue is about, and a list to add one from. */
function Links({
  icon,
  links,
  options,
  existing,
  badge,
  addLabel,
  hint,
  onOpen,
  onChange
}: {
  icon: ReactNode
  links: IssueLink[]
  /** What can be linked, with something to tell it apart by. */
  options: (IssueLink & { note?: string })[]
  /** Everything there is, by id, with its name now: a link to anything else was deleted. */
  existing: Map<string, string>
  /** Where a linked one stands. */
  badge?: (id: string) => ReactNode
  addLabel: string
  /** Why there may be nothing to add. */
  hint?: string
  onOpen: (id: string) => void
  onChange: (links: IssueLink[]) => void
}): React.JSX.Element {
  const left = options.filter((o) => !links.some((l) => l.id === o.id))
  return (
    <div className="space-y-1 p-3">
      {links.map((l) => {
        const name = existing.get(l.id)
        return (
          <div key={l.id} className="flex items-center gap-2 px-1 text-[12.5px]">
            <span className="shrink-0 text-gray-400">{icon}</span>
            {name === undefined ? (
              <span className="min-w-0 flex-1 truncate text-gray-400">
                {t('{name} (no longer in the app)', { name: l.name })}
              </span>
            ) : (
              <button
                className="min-w-0 flex-1 truncate text-left font-medium text-brand-600 hover:underline"
                onClick={() => onOpen(l.id)}
              >
                {name}
              </button>
            )}
            {badge?.(l.id)}
            <RemoveButton
              title={t('Remove link')}
              onClick={() => onChange(links.filter((x) => x.id !== l.id))}
            />
          </div>
        )
      })}
      <select
        aria-label={addLabel}
        className={cx(inputBase, 'w-full text-gray-600')}
        value=""
        disabled={left.length === 0}
        onChange={(e) => {
          const o = left.find((x) => x.id === e.target.value)
          if (o) onChange([...links, { id: o.id, name: o.name }])
        }}
      >
        <option value="">{addLabel}</option>
        {left.map((o) => (
          <option key={o.id} value={o.id}>
            {o.note ? `${o.name} · ${o.note}` : o.name}
          </option>
        ))}
      </select>
      {hint && <p className="px-1 text-[11.5px] leading-snug text-gray-500">{hint}</p>}
    </div>
  )
}

/** A text field that saves when it is left (or on Enter, on one line). */
function SavedText({
  value,
  onSave,
  required,
  multiline,
  className,
  placeholder,
  ariaLabel
}: {
  value: string
  /** When it isn't saved, the text stays as it was typed. */
  onSave: (value: string) => void
  /** Left empty, it goes back to what it was. */
  required?: boolean
  multiline?: boolean
  className?: string
  placeholder?: string
  ariaLabel?: string
}): React.JSX.Element {
  /** What was typed, until `value` is it. */
  const [draft, setDraft] = useState<string | null>(null)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    // unless more was typed meanwhile
    if (draft?.trim() === value) setDraft(null)
  }
  const commit = (): void => {
    if (draft === null) return
    if (draft.trim() === value || (required && !draft.trim())) setDraft(null)
    else onSave(draft)
  }
  const common = {
    'aria-label': ariaLabel,
    className: cx(inputBase, className),
    placeholder,
    value: draft ?? value,
    onBlur: commit
  }
  return multiline ? (
    <textarea {...common} onChange={(e) => setDraft(e.target.value)} />
  ) : (
    <input
      {...common}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
      }}
    />
  )
}
