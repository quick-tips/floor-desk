import { type ReactNode, useEffect, useState } from 'react'
import {
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  Paperclip,
  RefreshCw,
  ScrollText,
  Ticket
} from 'lucide-react'
import {
  ALL_LOCATIONS,
  type SiteTicket,
  type SiteTicketComment,
  type SiteTicketDetail,
  type SiteTicketFile,
  type TicketPriority
} from '../../../shared/types'
import { usePaneWidth } from '../components/PaneResizer'
import {
  Badge,
  Button,
  Empty,
  ErrorNote,
  SearchBox,
  SegmentedControl,
  SettingsCard
} from '../components/ui'
import { cx, rowCls } from '../lib/cls'
import { formatBytes, formatDateTime, ipcError, timeAgo } from '../lib/format'
import { api, useAnalyses, useSettings } from '../lib/hooks'
import { t, tc } from '../lib/i18n'
import { ISSUE_PRIORITY_COLORS } from '../lib/issues'
import { useNav } from '../lib/nav'
import { type Store, storeOf, useStored } from '../lib/store'
import {
  isStateChange,
  isTicketClosed,
  ticketCategory,
  ticketEvent,
  ticketStatus
} from '../lib/tickets'

type Show = 'open' | 'closed' | 'all'

/** Something read from the ticket server: as last read, while it is read again or can't be. */
interface Loaded<T> {
  data: T | null
  loading: boolean
  error: string
}

/** What was read, by location and by ticket: there at once when the page is opened again. */
const lists = storeOf<Loaded<SiteTicket[]>>({ data: null, loading: false, error: '' })
const details = storeOf<Loaded<SiteTicketDetail>>({ data: null, loading: false, error: '' })

async function load<T>(
  store: Store<Loaded<T>>,
  key: string,
  read: () => Promise<T>
): Promise<void> {
  if (store.get(key).loading) return
  store.patch(key, { loading: true })
  try {
    store.set(key, { data: await read(), loading: false, error: '' })
  } catch (e) {
    store.patch(key, { loading: false, error: ipcError(e) })
  }
}

const loadList = (locationId: string): Promise<void> =>
  load(lists, locationId, () => api.listSiteTickets(locationId))
const loadDetail = (ticketId: number): Promise<void> =>
  load(details, String(ticketId), () => api.getSiteTicket(ticketId))

/** Tickets' files being downloaded, by file: a download goes on when the page is left. */
const downloads = storeOf<{ busy?: boolean; path?: string; error?: string }>({})

/**
 * The tickets of the location's VOS project, whoever submitted them and from where: what VOS's
 * Ticket Submission lists (main/tickets.ts). Answering one is done in VOS.
 */
export default function TicketsPage({ ticketId }: { ticketId?: number }): React.JSX.Element {
  const settings = useSettings()
  const { go } = useNav()
  const [q, setQ] = useState('')
  const [show, setShow] = useState<Show>('open')
  const pane = usePaneWidth('tickets', { def: 360, min: 260, max: 560 })

  const locations = settings?.locations ?? []
  const locationId = settings?.activeLocationId ?? ''
  const { data, loading, error } = useStored(lists, locationId)

  useEffect(() => {
    if (locationId) void loadList(locationId)
  }, [locationId])

  const all = locationId === ALL_LOCATIONS
  const locName = (k: SiteTicket): string =>
    locations.find((l) => l.vosProjectCode === k.projectCode)?.name ?? k.projectCode

  const tickets = data ?? []
  const closed = tickets.filter((k) => isTicketClosed(k.status)).length
  const needle = q.trim().toLowerCase()
  const shown = tickets
    .filter((k) => show === 'all' || isTicketClosed(k.status) === (show === 'closed'))
    .filter(
      (k) =>
        !needle ||
        [
          k.caseNo,
          k.title,
          k.description,
          k.submitterName,
          k.submitterEmail,
          k.assigneeName,
          ticketStatus(k.status).label,
          locName(k)
        ].some((s) => s.toLowerCase().includes(needle))
    )

  return (
    <div className="flex h-full bg-canvas">
      <section
        style={{ width: pane.width }}
        className="relative flex shrink-0 flex-col border-r border-black/[0.08] bg-canvas"
      >
        <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
              {t('Tickets')}
            </h1>
            <Button
              size="sm"
              disabled={!locationId || loading}
              icon={<RefreshCw size={12} className={cx(loading && 'animate-spin')} />}
              onClick={() => {
                void loadList(locationId)
                if (ticketId) void loadDetail(ticketId)
              }}
            >
              {t('Refresh')}
            </Button>
          </div>
          <SearchBox placeholder={t('Search…')} value={q} onChange={(e) => setQ(e.target.value)} />
          <SegmentedControl
            size="sm"
            value={show}
            onChange={setShow}
            ariaLabel={t('Tickets to list')}
            options={[
              {
                value: 'open',
                label: <Count label={tc('ticket', 'Open')} n={tickets.length - closed} />
              },
              { value: 'closed', label: <Count label={t('Closed')} n={closed} /> },
              { value: 'all', label: <Count label={tc('ticket', 'All')} n={tickets.length} /> }
            ]}
          />
        </header>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {error && <ErrorNote className="rounded-[9px]">{error}</ErrorNote>}
          {shown.length === 0 && (data || !error) && (
            <p className="p-3 text-[13px] leading-relaxed text-gray-500">
              {!data
                ? t('Loading tickets from VOS…')
                : tickets.length > 0
                  ? t('No ticket matches.')
                  : t('No tickets yet. Submit one from an analysis, or in VOS.')}
            </p>
          )}
          {shown.map((k) => {
            const isSelected = k.ticketId === ticketId
            const status = ticketStatus(k.status)
            return (
              <button
                key={k.ticketId}
                onClick={() => go({ page: 'tickets', ticketId: k.ticketId })}
                className={cx(
                  'block w-full rounded-[9px] px-3 py-2.5 text-left transition-colors',
                  rowCls(isSelected)
                )}
              >
                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      'flex-1 truncate text-[13px]',
                      isSelected ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
                    )}
                  >
                    {k.title}
                  </span>
                  <Priority priority={k.priority} className="shrink-0 py-0 text-[10px]" />
                </div>
                <div className="mt-1 flex items-center gap-2 text-[11.5px] text-gray-500">
                  <Badge color={status.color} className="shrink-0 py-0 text-[10px]">
                    {status.label}
                  </Badge>
                  <span className="truncate">{k.submitterName || k.submitterEmail}</span>
                  {all && (
                    <Badge className="min-w-0 py-0 text-[10px]">
                      <span className="truncate" title={locName(k)}>
                        {locName(k)}
                      </span>
                    </Badge>
                  )}
                  {k.createdAt && (
                    <span
                      className="ml-auto shrink-0 text-gray-400 tabular-nums"
                      title={t('Submitted {when}', { when: formatDateTime(k.createdAt) })}
                    >
                      {timeAgo(k.createdAt)}
                    </span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
        {pane.handle}
      </section>
      <section className="min-w-0 flex-1 overflow-y-auto bg-canvas">
        {ticketId ? (
          <TicketView
            key={ticketId}
            ticketId={ticketId}
            listed={tickets.find((k) => k.ticketId === ticketId)}
          />
        ) : (
          <Empty icon={<Ticket size={30} strokeWidth={1.6} />} title={t('Pick a ticket')}>
            {t(
              "These are the tickets in VOS's Ticket Submission: the ones submitted here from an analysis, and everyone else's."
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

function Priority({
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

function TicketView({
  ticketId,
  listed
}: {
  ticketId: number
  /** The ticket as the list has it: shown until the rest is read. */
  listed?: SiteTicket
}): React.JSX.Element {
  const { go } = useNav()
  const [analyses] = useAnalyses()
  const { data, error } = useStored(details, String(ticketId))
  const [vosError, setVosError] = useState('')

  useEffect(() => {
    void loadDetail(ticketId)
  }, [ticketId])

  const ticket = data?.ticket ?? listed
  if (!ticket) {
    return error ? (
      <div className="p-6">
        <ErrorNote large className="rounded-[10px]">
          {error}
        </ErrorNote>
      </div>
    ) : (
      <Empty icon={<Loader2 size={28} className="animate-spin" />} title={t('Loading…')} />
    )
  }

  const status = ticketStatus(ticket.status)
  const from = analyses.filter((a) => a.tickets?.some((k) => k.ticketId === ticketId))
  // the detail leaves out who is on it; the list has the name
  const assignee = ticket.assigneeName || listed?.assigneeName

  return (
    <div className="flex min-h-full flex-col">
      <header className="app-drag sticky top-0 z-10 flex min-h-[56px] flex-wrap items-center gap-3 border-b border-black/[0.08] bg-canvas/85 px-6 py-2.5 backdrop-blur-xl">
        <div className="min-w-44 flex-1">
          <h2 className="selectable text-[15px] font-semibold break-words text-gray-900">
            {ticket.title}
          </h2>
          <p className="selectable font-mono text-[11.5px] text-gray-500">{ticket.caseNo}</p>
        </div>
        <Priority priority={ticket.priority} />
        <Badge color={status.color}>{status.label}</Badge>
        <Button
          size="sm"
          icon={<ExternalLink size={12} />}
          title={t(
            "Opens VOS's Ticket Submission and copies the ticket's number, to search for it there"
          )}
          onClick={() => {
            setVosError('')
            api.openTicketInVos(ticket.caseNo).catch((e) => setVosError(ipcError(e)))
          }}
        >
          {t('View in VOS')}
        </Button>
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        {[error, vosError].filter(Boolean).map((e) => (
          <ErrorNote key={e} large className="rounded-[10px]">
            {e}
          </ErrorNote>
        ))}
        {ticket.status === 'SOLUTION_PROVIDED' && (
          <p className="text-[12.5px] leading-relaxed text-gray-600">
            {t('The support team is waiting to hear if its solution worked. Answer it in VOS.')}
          </p>
        )}

        <SettingsCard title={t('Details')}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-4 text-[13px]">
            <Fact label={t('Submitted by')}>
              {[ticket.submitterName, ticket.submitterEmail].filter(Boolean).join(' · ')}
            </Fact>
            <Fact label={t('On it at the support team')}>{assignee}</Fact>
            <Fact label={t('Submitted')}>
              {ticket.createdAt && formatDateTime(ticket.createdAt)}
            </Fact>
            <Fact label={t('Last changed')}>
              {ticket.updatedAt && formatDateTime(ticket.updatedAt)}
            </Fact>
            <Fact label={t('Fault time')} title={t('As it was entered')}>
              {ticket.occurredAt}
            </Fact>
            <Fact label={tc('ticket', 'Type')}>{ticketCategory(ticket.category)}</Fact>
          </dl>
          {from.map((a) => (
            <button
              key={a.id}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[12.5px] font-medium text-brand-600 hover:underline"
              onClick={() => go({ page: 'analyses', analysisId: a.id })}
            >
              <ScrollText size={14} className="shrink-0 text-gray-400" />
              <span className="truncate">
                {t('Submitted from the analysis {title}', { title: a.title })}
              </span>
            </button>
          ))}
        </SettingsCard>

        <SettingsCard title={t('Description')}>
          <Text>{ticket.description}</Text>
        </SettingsCard>

        {data?.solution && (
          <SettingsCard title={t('Solution')}>
            <Text>{data.solution}</Text>
          </SettingsCard>
        )}

        {data ? (
          <>
            {data.files.length > 0 && (
              <SettingsCard title={t('Files')}>
                {data.files.map((f) => (
                  <FileRow key={f.id} file={f} />
                ))}
              </SettingsCard>
            )}
            <SettingsCard title={t('Comments')}>
              {data.comments.length === 0 && (
                <p className="p-4 text-[12.5px] text-gray-500">{t('No comments yet.')}</p>
              )}
              {data.comments.map((c) => (
                <CommentRow key={c.id} comment={c} customer={ticket.submitterName} />
              ))}
            </SettingsCard>
            {data.history.length > 0 && (
              <SettingsCard title={t('History')}>
                {data.history.map((h) => (
                  <div key={h.id} className="flex items-start gap-3 px-4 py-2.5">
                    <span className="w-40 shrink-0 pt-0.5 text-[11.5px] text-gray-400 tabular-nums">
                      {h.at && formatDateTime(h.at)}
                    </span>
                    <div className="min-w-0 flex-1 text-[13px]">
                      <p className="text-gray-900">{ticketEvent(h.title)}</p>
                      {h.content && !isStateChange(h.content) && (
                        <p className="selectable mt-0.5 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-gray-500">
                          {h.content}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </SettingsCard>
            )}
          </>
        ) : (
          !error && (
            <p className="flex items-center gap-2 text-[12.5px] text-gray-500">
              <Loader2 size={13} className="animate-spin" />
              {t('Loading…')}
            </p>
          )
        )}
      </div>
    </div>
  )
}

function Fact({
  label,
  title,
  children
}: {
  label: string
  title?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className="min-w-0" title={title}>
      <dt className="text-[11.5px] text-gray-500">{label}</dt>
      <dd className="selectable mt-0.5 break-words text-gray-900 tabular-nums">
        {children || '—'}
      </dd>
    </div>
  )
}

function Text({ children }: { children: string }): React.JSX.Element {
  return (
    <p className="selectable p-4 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-gray-900">
      {children || '—'}
    </p>
  )
}

function CommentRow({
  comment,
  customer
}: {
  comment: SiteTicketComment
  customer: string
}): React.JSX.Element {
  return (
    <div>
      <div className="space-y-1 px-4 py-3">
        <div className="flex items-center gap-2 text-[11.5px] text-gray-500">
          <span className="font-medium text-gray-700">
            {comment.fromCustomer ? customer || t('Customer') : t('Support team')}
          </span>
          {comment.at && <span className="tabular-nums">{formatDateTime(comment.at)}</span>}
          {comment.internal && (
            <Badge color="#ff9f0a" className="py-0 text-[10px]">
              {t('Not shown to the customer')}
            </Badge>
          )}
        </div>
        {comment.content && (
          <p className="selectable text-[13px] leading-relaxed break-words whitespace-pre-wrap text-gray-900">
            {comment.content}
          </p>
        )}
      </div>
      {comment.files.map((f) => (
        <FileRow key={f.id} file={f} />
      ))}
    </div>
  )
}

function FileRow({ file }: { file: SiteTicketFile }): React.JSX.Element {
  const key = String(file.id)
  const { busy, path, error } = useStored(downloads, key)

  const download = async (): Promise<void> => {
    downloads.set(key, { busy: true })
    try {
      downloads.set(key, { path: (await api.downloadTicketFile(file)) ?? undefined })
    } catch (e) {
      downloads.set(key, { error: ipcError(e) })
    }
  }

  return (
    <div className="px-4 py-2">
      <div className="flex items-center gap-2.5 text-[12.5px]">
        <Paperclip size={13} className="shrink-0 text-gray-400" />
        <span className="min-w-0 flex-1 truncate text-gray-900" title={file.name}>
          {file.name}
        </span>
        <span className="shrink-0 text-[11.5px] text-gray-500 tabular-nums">
          {formatBytes(file.size)}
        </span>
        {path && (
          <Button
            size="sm"
            variant="ghost"
            icon={<FolderOpen size={12} />}
            onClick={() => void api.showItem(path)}
          >
            {t('Show in folder')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          icon={busy ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
          onClick={() => void download()}
        >
          {t('Download')}
        </Button>
      </div>
      {error && <p className="mt-1 text-[12px] text-red-600">{error}</p>}
    </div>
  )
}
