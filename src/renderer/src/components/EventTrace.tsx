import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Info,
  Loader2,
  MapPin,
  Search,
  UserRound
} from 'lucide-react'
import type { VosDownload, VosEvent, VosEventKind, VosEventPage } from '../../../shared/types'
import { eventTraceMissingText, msToWall, wallMsOf } from '../../../shared/vos'
import { Button } from './ui'
import RobotLogsDialog from './RobotLogsDialog'
import { cx, inputBase, searchInputCls, tagStyle } from '../lib/cls'
import { api } from '../lib/hooks'
import { formatBytes, ipcError } from '../lib/format'
import { t, tl, tp } from '../lib/i18n'

// The VOS event trace (Statistical Report → Event Trace): faults on the left, VOS operations and
// hardware events (e-stop, safety bumper, buttons...) on the right, times in the middle, newest
// first. VOS pages oldest first, so the list starts at its last page and older pages load as you
// scroll.

/** `label` is shown with t(); the agent is told it in English (describe). */
const KIND: Record<
  VosEventKind,
  { label: string; color: string; icon: typeof AlertTriangle; left: boolean }
> = {
  fault: { label: tl('Fault started'), color: '#ff3b30', icon: AlertTriangle, left: true },
  faultEnd: { label: tl('Fault recovered'), color: '#28cd41', icon: CheckCircle2, left: true },
  operation: { label: tl('VOS operation'), color: '#007aff', icon: UserRound, left: false },
  hardware: { label: tl('Hardware event'), color: '#f56c00', icon: Cpu, left: false }
}

/** VOS's hardware action keys, with its own English wording (shown with t()). */
const HARDWARE: Record<string, string> = {
  estopPressed: tl('Onboard emergency stop activated'),
  estopReleased: tl('Onboard emergency stop released'),
  edgeTouched: tl('Safety bumper triggered'),
  edgeReleased: tl('Safety bumper released'),
  lockEngaged: tl('Lock engaged (lock lever pulled down)'),
  lockReleased: tl('Lock released'),
  resetPressed: tl('RESET button pressed'),
  resetReleased: tl('RESET button released'),
  startPressed: tl('START button pressed'),
  startReleased: tl('START button released'),
  ceSystemMode: tl('Switched to system CE mode'),
  ceStandaloneMode: tl('Switched to standalone CE mode')
}

type Source = '' | 'FAULT' | 'OPERATION' | 'HARDWARE'

const SOURCES: [Source, string, string][] = [
  ['', tl('All events'), tl('Code or action')],
  ['FAULT', tl('Faults'), tl('Fault code')],
  ['OPERATION', tl('VOS operations'), tl('Operation')],
  ['HARDWARE', tl('Hardware events'), tl('Hardware action')]
]

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')
/** Epoch ms -> this machine's local "YYYY-MM-DD HH:mm:ss". */
const localWall = (t: number): string => msToWall(wallMsOf(new Date(t)))

/** Repeats of the same VOS operation on one robot, back to back, become one node (as VOS does). */
function merge(events: VosEvent[]): VosEvent[] {
  const out: VosEvent[] = []
  for (const e of events) {
    const last = out[out.length - 1]
    if (
      last &&
      e.kind === 'operation' &&
      last.kind === 'operation' &&
      e.behavior &&
      last.behavior &&
      last.robotIp === e.robotIp &&
      e.behavior.includes(last.behavior)
    ) {
      out[out.length - 1] = { ...last, count: last.count + e.count }
    } else {
      out.push(e)
    }
  }
  return out
}

function jsonOf(s: string): unknown {
  const t = s.trim()
  if (t[0] !== '{' && t[0] !== '[') return undefined
  try {
    return JSON.parse(t)
  } catch {
    return undefined
  }
}

interface Result {
  key: string
  /** Location whose VOS answered. */
  locationId?: string
  /** The auto refresh this answers (see refreshKey). */
  refresh: number
  /** Pages loaded, newest first: VOS's last page, then the ones before it. */
  pages: VosEventPage[]
  /** Page 1, asked for first to learn the total; shown once paging back reaches it. */
  head?: VosEventPage
  error: string
}

/** How many pages VOS has for these filters. */
const pageCountOf = (p: VosEventPage): number => Math.max(1, Math.ceil(p.total / p.pageSize))

/** Scrolled further down than this, the list counts as being read (auto refresh waits). */
const BROWSING_PX = 60

/**
 * Events between `from` and `to` (epoch ms) for the robots in `ips` ([] = all robots; null = the
 * filters match no robot). `showRobot` adds each event's robot and a link to its timeline. On a
 * VOS server without the Event Trace (older than 1.4.0), says so, followed by `missingHint`.
 */
export default function EventTrace({
  locationId,
  ips,
  from,
  to,
  reloadKey,
  refreshKey = 0,
  showRobot,
  onOpenRobot,
  onBrowsing,
  missingHint
}: {
  locationId?: string
  ips: string[] | null
  from: number
  to: number
  reloadKey: number
  /** Bumped by auto refresh: reloads without dimming the list, which stays if VOS fails. */
  refreshKey?: number
  showRobot: boolean
  onOpenRobot?: (ip: string, time: number) => void
  /** Whether the list is scrolled down to older events, so auto refresh should wait. */
  onBrowsing?: (browsing: boolean) => void
  /** Where to look instead when this VOS server has no Event Trace. */
  missingHint?: string
}): React.JSX.Element {
  const [source, setSource] = useState<Source>('')
  const [text, setText] = useState('')
  const [behavior, setBehavior] = useState('')
  const [res, setRes] = useState<Result | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [exported, setExported] = useState<
    { state: 'busy' } | { state: 'done'; d: VosDownload } | { state: 'error'; error: string } | null
  >(null)
  const moreInFlight = useRef(false)
  const sentinel = useRef<HTMLDivElement>(null)

  const base = useMemo(
    () => ({
      locationId,
      from,
      to,
      ips: ips ?? [],
      source: source || undefined,
      behavior: behavior || undefined
    }),
    [locationId, from, to, ips, source, behavior]
  )
  const key = `${JSON.stringify(base)}|${reloadKey}|${refreshKey}`
  const current = res?.key === key
  const loading = ips !== null && !current
  /** An auto refresh is loading: the list on screen stays as it is meanwhile. */
  const quiet = !!res && res.refresh !== refreshKey

  useEffect(() => {
    if (ips === null) return
    let live = true
    const load = async (): Promise<Result> => {
      const head = await api.vosEvents({ ...base, page: 1 })
      const count = pageCountOf(head)
      const r = { key, locationId, refresh: refreshKey, head, error: '' }
      if (count <= 1) return { ...r, pages: [head] }
      const pages = [await api.vosEvents({ ...base, page: count })]
      // a nearly empty last page would leave the first screen bare: add the page before it
      if (pages[0].events.length < head.pageSize / 2)
        pages.push(count === 2 ? head : await api.vosEvents({ ...base, page: count - 1 }))
      return { ...r, pages }
    }
    load()
      .then((r) => {
        if (live) setRes(r)
      })
      .catch((e) => {
        if (!live) return
        const error = ipcError(e)
        // an auto refresh that fails keeps the events shown, under the error
        setRes((r) =>
          r && r.refresh !== refreshKey
            ? { ...r, key, refresh: refreshKey, error }
            : { key, refresh: refreshKey, pages: [], error }
        )
      })
    return () => {
      live = false
    }
  }, [ips, base, key, refreshKey, locationId])

  // a list that is gone is no longer being read
  const browsingRef = useRef(onBrowsing)
  useEffect(() => {
    browsingRef.current = onBrowsing
  })
  useEffect(() => () => browsingRef.current?.(false), [])

  // the oldest page loaded so far; the one before it is next
  const oldest = current ? res.pages[res.pages.length - 1] : undefined
  const hasMore = !!oldest && oldest.page > 1 && !res?.error
  const head = current ? res.head : undefined

  const loadMore = useCallback(() => {
    if (!oldest || !hasMore || moreInFlight.current) return
    const page = oldest.page - 1
    const add = (p: VosEventPage): void =>
      setRes((r) => (r && r.key === key ? { ...r, pages: [...r.pages, p] } : r))
    if (page === 1 && head) {
      add(head)
      return
    }
    moreInFlight.current = true
    setLoadingMore(true)
    api
      .vosEvents({ ...base, page })
      .then(add)
      .catch((e) => setRes((r) => (r && r.key === key ? { ...r, error: ipcError(e) } : r)))
      .finally(() => {
        moreInFlight.current = false
        setLoadingMore(false)
      })
  }, [oldest, hasMore, head, base, key])

  // Load the next page when the end of the list scrolls into view (and again after each page
  // while it is still in view: re-observing reports the current state).
  const loadMoreRef = useRef(loadMore)
  useEffect(() => {
    loadMoreRef.current = loadMore
  })
  const pageCount = current ? res.pages.length : 0
  useEffect(() => {
    const el = sentinel.current
    if (!el || !hasMore) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMoreRef.current()
      },
      { rootMargin: '300px' }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [hasMore, pageCount])

  const pages = res?.pages
  const rows = useMemo(() => {
    const byId = new Map<string, VosEvent>()
    for (const p of pages ?? []) for (const e of p.events) byId.set(e.id, e)
    // merged in time order (as VOS does), then shown newest first
    const list = merge([...byId.values()].sort((a, b) => a.time - b.time)).reverse()
    const walls = list.map((ev) => (ev.time ? localWall(ev.time) : ''))
    return list.map((ev, i) => {
      const day = walls[i].slice(0, 10)
      return { ev, wall: walls[i], day, newDay: !!day && day !== walls[i - 1]?.slice(0, 10) }
    })
  }, [pages])
  const events = rows.map((r) => r.ev)
  const first = res?.head ?? pages?.[0]
  const total = first?.total ?? 0
  const faults = first?.faults ?? events.filter((e) => KIND[e.kind].left).length
  const others = first?.others ?? events.length - faults
  const placeholder = SOURCES.find(([s]) => s === source)?.[2] ?? ''
  /** This VOS server has no Event Trace (kept while other filters load: it is server-wide). */
  const missing = res?.locationId === locationId ? res?.head?.missing : undefined

  if (missing) {
    return (
      <div className="min-h-0 flex-1 bg-canvas/45 px-4 py-3">
        <div className="selectable flex gap-1.5 rounded-[9px] border border-amber-500/25 bg-amber-500/[0.07] p-2.5 text-[12px] text-amber-800">
          <Info size={13} className="mt-0.5 shrink-0" />
          <span>
            {eventTraceMissingText(missing, t)}
            {missingHint && ` ${missingHint}`}
          </span>
        </div>
      </div>
    )
  }

  const exportNow = async (): Promise<void> => {
    setExported({ state: 'busy' })
    try {
      setExported({ state: 'done', d: await api.vosExportEvents({ ...base, page: 1 }) })
    } catch (e) {
      setExported({ state: 'error', error: ipcError(e) })
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-canvas/45">
      <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.06] bg-white px-4 py-2">
        <select
          className={cx(inputBase, 'h-7 py-0.5 text-[12px]')}
          value={source}
          onChange={(e) => setSource(e.target.value as Source)}
        >
          {SOURCES.map(([s, label]) => (
            <option key={s} value={s}>
              {t(label)}
            </option>
          ))}
        </select>
        <form
          className="relative w-56"
          onSubmit={(e) => {
            e.preventDefault()
            setBehavior(text.trim())
          }}
        >
          <Search size={13} className="pointer-events-none absolute left-2.5 top-2 text-gray-400" />
          <input
            className={cx(searchInputCls, 'h-7 py-0.5 text-[12px]')}
            placeholder={t('{what} (Enter)', { what: placeholder && t(placeholder) })}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (!e.target.value.trim() && behavior) setBehavior('')
            }}
          />
        </form>
        <span className="flex items-center gap-1.5 text-[11.5px] text-gray-500 tabular-nums">
          {(loading || loadingMore) && (
            <Loader2 size={11} className="animate-spin text-brand-500" />
          )}
          {current && !res.error && (
            <>
              {tp(total, '{n} event', '{n} events')}
              <Dot color={KIND.fault.color} /> {t('faults {n}', { n: faults })}
              <Dot color={KIND.operation.color} />
              <Dot color={KIND.hardware.color} /> {t('operations & hardware {n}', { n: others })}
            </>
          )}
        </span>
        <div className="flex-1" />
        {exported?.state === 'done' && (
          <button
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-brand-600 hover:underline"
            title={t('Saved {file} ({size})', {
              file: exported.d.file,
              size: formatBytes(exported.d.bytes)
            })}
            onClick={() => void api.showItem(exported.d.file)}
          >
            <FolderOpen size={12} /> {t('Show export')}
          </button>
        )}
        {exported?.state === 'error' && (
          <span className="max-w-72 truncate text-[11.5px] text-red-600" title={exported.error}>
            {exported.error}
          </span>
        )}
        <Button
          size="sm"
          disabled={!current || !total || exported?.state === 'busy'}
          title={t(
            "Export these events as an Excel file (VOS's own export) to your Downloads folder"
          )}
          icon={
            exported?.state === 'busy' ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Download size={12} />
            )
          }
          onClick={() => void exportNow()}
        >
          {t('Export')}
        </Button>
      </div>

      <div
        className={cx(
          'min-h-0 flex-1 overflow-y-auto px-4 pb-6 transition-opacity',
          loading && res && !quiet && 'opacity-60'
        )}
        onScroll={(e) => onBrowsing?.(e.currentTarget.scrollTop > BROWSING_PX)}
      >
        {ips === null && (
          <p className="py-4 text-[13px] text-gray-500">{t('No robot matches these filters.')}</p>
        )}
        {res?.error && (
          <div className="selectable mt-3 flex gap-1.5 rounded-[9px] border border-red-500/20 bg-red-500/[0.06] p-2.5 text-[12px] text-red-700">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {res.error}
          </div>
        )}
        {!res && loading && (
          <p className="flex items-center gap-1.5 py-4 text-[12px] text-gray-500">
            <Loader2 size={12} className="animate-spin text-brand-500" />{' '}
            {t('Loading events from VOS…')}
          </p>
        )}
        {current && !res.error && events.length === 0 && (
          <p className="py-4 text-[13px] text-gray-500">
            {t(
              'No events match these filters in this window. Try a longer window or another event type.'
            )}
          </p>
        )}

        {events.length > 0 && (
          <>
            <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1fr)] gap-x-4 bg-[#f9f9fb]/92 py-2 text-center text-[11px] font-semibold text-gray-500 backdrop-blur-md">
              <span>{t('Faults')}</span>
              <span>{t('Time')}</span>
              <span>{t('VOS operations / hardware')}</span>
            </div>
            <div className="relative">
              <div
                className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-black/[0.08]"
                aria-hidden
              />
              {rows.map(({ ev, wall, day, newDay }) => {
                const k = KIND[ev.kind]
                const card = (
                  <EventCard
                    ev={ev}
                    locationId={locationId}
                    showRobot={showRobot}
                    onOpenRobot={onOpenRobot}
                  />
                )
                return (
                  <div key={ev.id}>
                    {newDay && (
                      <div className="relative z-[1] my-2.5 flex justify-center">
                        <span className="rounded-full border border-black/[0.08] bg-white px-3 py-0.5 text-[11px] font-medium text-gray-600 shadow-2xs tabular-nums">
                          {day}
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1fr)] items-center gap-x-4 py-1.5">
                      <div>{k.left && card}</div>
                      <div className="relative z-[1] flex flex-col items-center">
                        <span
                          className="mb-1 h-2.5 w-2.5 rounded-full"
                          style={{ background: k.color, boxShadow: '0 0 0 2.5px #f9f9fb' }}
                        />
                        <span className="rounded-full border border-black/[0.08] bg-white px-2.5 py-0.5 text-center shadow-2xs tabular-nums">
                          <span className="block font-mono text-[11.5px] font-semibold text-gray-800">
                            {wall.slice(11, 19)}
                            <span className="font-normal text-gray-400">
                              .{pad(new Date(ev.time).getMilliseconds(), 3)}
                            </span>
                          </span>
                        </span>
                      </div>
                      <div>{!k.left && card}</div>
                    </div>
                  </div>
                )
              })}
            </div>
            <div ref={sentinel} className="flex justify-center py-4 text-[11.5px] text-gray-400">
              {hasMore ? (
                <Button size="sm" variant="secondary" disabled={loadingMore} onClick={loadMore}>
                  {loadingMore
                    ? t('Loading…')
                    : t('Load older ({shown} of {total} shown)', {
                        shown: events.length,
                        total
                      })}
                </Button>
              ) : (
                current && !res.error && t('Start of the window')
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function Dot({ color }: { color: string }): React.JSX.Element {
  return <span className="ml-1.5 h-2 w-2 rounded-full" style={{ background: color }} />
}

function EventCard({
  ev,
  locationId,
  showRobot,
  onOpenRobot
}: {
  ev: VosEvent
  locationId?: string
  showRobot: boolean
  onOpenRobot?: (ip: string, time: number) => void
}): React.JSX.Element {
  const k = KIND[ev.kind]
  const Icon = k.icon
  const [logsOpen, setLogsOpen] = useState(false)
  const tag = ev.kind === 'hardware' ? (HARDWARE[ev.behavior] ?? ev.behavior) : ev.behavior
  const shownTag = ev.kind === 'hardware' && HARDWARE[ev.behavior] ? t(tag) : tag
  const content =
    ev.content && ev.content !== '-' && ev.content !== ev.behavior && ev.content !== tag
      ? ev.content
      : ''
  const json = content ? jsonOf(content) : undefined
  return (
    <article className="mac-card p-3 text-[12px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border"
          style={tagStyle(k.color)}
        >
          <Icon size={11} />
        </span>
        <span className="font-semibold text-gray-900">{t(k.label)}</span>
        {tag && (
          <span className="selectable rounded-md bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-gray-800">
            {shownTag}
            {ev.count > 1 && <span className="text-gray-500"> × {ev.count}</span>}
          </span>
        )}
        <span className="flex-1" />
        {ev.x && ev.y && (
          <span className="inline-flex items-center gap-1 text-gray-500 tabular-nums">
            <MapPin size={11} className="text-gray-400" />
            {ev.x}, {ev.y} mm
          </span>
        )}
        {ev.duration && <span className="text-gray-500 tabular-nums">{ev.duration}</span>}
        {ev.kind === 'operation' && ev.operator && (
          <span className="text-gray-500">{t('by {operator}', { operator: ev.operator })}</span>
        )}
      </div>
      {content &&
        (json !== undefined ? (
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px] font-medium text-gray-500 hover:text-gray-800">
              {t('Details (JSON)')}
            </summary>
            <pre className="selectable mt-1.5 max-h-60 overflow-auto rounded-[7px] bg-canvas p-2 font-mono text-[11px] text-gray-700">
              {JSON.stringify(json, null, 2)}
            </pre>
          </details>
        ) : (
          <div className="selectable mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded-[7px] bg-canvas px-2.5 py-1.5 text-gray-700">
            {content}
          </div>
        ))}
      {(showRobot || ev.robotIp) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-black/[0.05] pt-1.5 text-[11px] text-gray-500">
          {showRobot && (
            <>
              <span className="font-mono font-medium text-gray-800">{ev.robotCode || '—'}</span>
              {ev.robotIp && <span className="font-mono">{ev.robotIp}</span>}
              {(ev.robotType || ev.robotSubType) && (
                <span>{[ev.robotType, ev.robotSubType].filter(Boolean).join(' / ')}</span>
              )}
            </>
          )}
          {/* kept together, at the right (on a line of their own when the robot's info is long) */}
          {ev.robotIp && (
            <span className="ml-auto flex items-center gap-3 whitespace-nowrap">
              <button
                className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline"
                title={t(
                  "The robot's own logs around this {event} (as Robot Logs → Download), and analyze them",
                  { event: t(k.label).toLowerCase() }
                )}
                onClick={() => setLogsOpen(true)}
              >
                <Download size={11} /> {t('Download logs')}
              </button>
              {onOpenRobot && (
                <button
                  className="font-medium text-brand-600 hover:underline"
                  title={t("Open this robot's error timeline at this moment")}
                  onClick={() => onOpenRobot(ev.robotIp, ev.time)}
                >
                  {t('Robot timeline →')}
                </button>
              )}
            </span>
          )}
        </div>
      )}
      {logsOpen && (
        <RobotLogsDialog
          robot={{ ip: ev.robotIp, label: ev.robotCode || ev.robotIp }}
          locationId={locationId}
          at={localWall(ev.time)}
          faultCodes={ev.kind === 'fault' || ev.kind === 'faultEnd' ? ev.behavior : ''}
          event={describe(ev, tag, json === undefined ? content : '')}
          onClose={() => setLogsOpen(false)}
        />
      )}
    </article>
  )
}

/** One line about an event for the agent, e.g. `Hardware event "Safety bumper triggered" on M5_6 at …`. */
function describe(ev: VosEvent, tag: string, text: string): string {
  const k = KIND[ev.kind]
  const detail = text.replace(/\s+/g, ' ').trim()
  return [
    k.label,
    tag && `"${tag}"`,
    ev.count > 1 && `(× ${ev.count})`,
    detail && `(${detail.length > 200 ? `${detail.slice(0, 200)}…` : detail})`,
    ev.kind === 'operation' && ev.operator && `by ${ev.operator}`,
    `on ${ev.robotCode || ev.robotIp}`,
    `at ${localWall(ev.time)}.${pad(new Date(ev.time).getMilliseconds(), 3)}`,
    ev.duration && `lasting ${ev.duration}`,
    ev.x && ev.y && `at position ${ev.x}, ${ev.y} mm`
  ]
    .filter(Boolean)
    .join(' ')
}
