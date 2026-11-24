import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Loader2,
  MapPin,
  Search,
  UserRound
} from 'lucide-react'
import type { VosDownload, VosEvent, VosEventKind, VosEventPage } from '../../../shared/types'
import { msToWall, wallMsOf } from '../../../shared/vos'
import { Button } from './ui'
import RobotLogsDialog from './RobotLogsDialog'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api } from '../lib/hooks'
import { formatBytes } from '../lib/format'

// The VOS event trace (Statistical Report → Event Trace): faults on the left, VOS operations and
// hardware events (e-stop, safety bumper, buttons...) on the right, times in the middle, oldest
// first as VOS pages it. More pages load as you scroll.

const KIND: Record<
  VosEventKind,
  { label: string; color: string; icon: typeof AlertTriangle; left: boolean }
> = {
  fault: { label: 'Fault started', color: '#e66767', icon: AlertTriangle, left: true },
  faultEnd: { label: 'Fault recovered', color: '#0ca30c', icon: CheckCircle2, left: true },
  operation: { label: 'VOS operation', color: '#3987e5', icon: UserRound, left: false },
  hardware: { label: 'Hardware event', color: '#d95926', icon: Cpu, left: false }
}

/** VOS's hardware action keys, with its own English wording. */
const HARDWARE: Record<string, string> = {
  estopPressed: 'Onboard emergency stop activated',
  estopReleased: 'Onboard emergency stop released',
  edgeTouched: 'Safety bumper triggered',
  edgeReleased: 'Safety bumper released',
  lockEngaged: 'Lock engaged (lock lever pulled down)',
  lockReleased: 'Lock released',
  resetPressed: 'RESET button pressed',
  resetReleased: 'RESET button released',
  startPressed: 'START button pressed',
  startReleased: 'START button released',
  ceSystemMode: 'Switched to system CE mode',
  ceStandaloneMode: 'Switched to standalone CE mode'
}

type Source = '' | 'FAULT' | 'OPERATION' | 'HARDWARE'

const SOURCES: [Source, string, string][] = [
  ['', 'All events', 'Code or action'],
  ['FAULT', 'Faults', 'Fault code'],
  ['OPERATION', 'VOS operations', 'Operation'],
  ['HARDWARE', 'Hardware events', 'Hardware action']
]

const ipcError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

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
  pages: VosEventPage[]
  error: string
}

/**
 * Events between `from` and `to` (epoch ms) for the robots in `ips` ([] = all robots; null = the
 * filters match no robot). `showRobot` adds each event's robot and a link to its timeline.
 */
export default function EventTrace({
  ips,
  from,
  to,
  reloadKey,
  showRobot,
  onOpenRobot
}: {
  ips: string[] | null
  from: number
  to: number
  reloadKey: number
  showRobot: boolean
  onOpenRobot?: (ip: string, time: number) => void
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
      from,
      to,
      ips: ips ?? [],
      source: source || undefined,
      behavior: behavior || undefined
    }),
    [from, to, ips, source, behavior]
  )
  const key = `${JSON.stringify(base)}|${reloadKey}`
  const current = res?.key === key
  const loading = ips !== null && !current

  useEffect(() => {
    if (ips === null) return
    let live = true
    api
      .vosEvents({ ...base, page: 1 })
      .then((p) => {
        if (live) setRes({ key, pages: [p], error: '' })
      })
      .catch((e) => {
        if (live) setRes({ key, pages: [], error: ipcError(e) })
      })
    return () => {
      live = false
    }
  }, [ips, base, key])

  const last = current ? res.pages[res.pages.length - 1] : undefined
  const hasMore =
    !!last && last.events.length > 0 && last.page * last.pageSize < last.total && !res?.error

  const loadMore = useCallback(() => {
    if (!last || !hasMore || moreInFlight.current) return
    moreInFlight.current = true
    setLoadingMore(true)
    api
      .vosEvents({ ...base, page: last.page + 1 })
      .then((p) => setRes((r) => (r && r.key === key ? { ...r, pages: [...r.pages, p] } : r)))
      .catch((e) => setRes((r) => (r && r.key === key ? { ...r, error: ipcError(e) } : r)))
      .finally(() => {
        moreInFlight.current = false
        setLoadingMore(false)
      })
  }, [last, hasMore, base, key])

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
    const list = merge([...byId.values()].sort((a, b) => a.time - b.time))
    const walls = list.map((ev) => (ev.time ? localWall(ev.time) : ''))
    return list.map((ev, i) => {
      const day = walls[i].slice(0, 10)
      return { ev, wall: walls[i], day, newDay: !!day && day !== walls[i - 1]?.slice(0, 10) }
    })
  }, [pages])
  const events = rows.map((r) => r.ev)
  const first = pages?.[0]
  const total = first?.total ?? 0
  const faults = first?.faults ?? events.filter((e) => KIND[e.kind].left).length
  const others = first?.others ?? events.length - faults
  const placeholder = SOURCES.find(([s]) => s === source)?.[2] ?? ''

  const exportNow = async (): Promise<void> => {
    setExported({ state: 'busy' })
    try {
      setExported({ state: 'done', d: await api.vosExportEvents({ ...base, page: 1 }) })
    } catch (e) {
      setExported({ state: 'error', error: ipcError(e) })
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-4 pb-2 pt-3">
        <select
          className={cx(inputBase, 'py-1 text-xs')}
          value={source}
          onChange={(e) => setSource(e.target.value as Source)}
        >
          {SOURCES.map(([s, label]) => (
            <option key={s} value={s}>
              {label}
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
          <Search size={14} className="absolute left-2.5 top-2 text-slate-500" />
          <input
            className={cx(inputCls, 'py-1 pl-8 text-xs')}
            placeholder={`${placeholder} (Enter)`}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              if (!e.target.value.trim() && behavior) setBehavior('')
            }}
          />
        </form>
        <span className="flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
          {(loading || loadingMore) && <Loader2 size={11} className="animate-spin" />}
          {current && !res.error && (
            <>
              {total} event{total === 1 ? '' : 's'}
              <Dot color={KIND.fault.color} /> faults {faults}
              <Dot color={KIND.operation.color} />
              <Dot color={KIND.hardware.color} /> operations &amp; hardware {others}
            </>
          )}
        </span>
        <div className="flex-1" />
        {exported?.state === 'done' && (
          <button
            className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
            title={`Saved ${exported.d.file} (${formatBytes(exported.d.bytes)})`}
            onClick={() => void api.showItem(exported.d.file)}
          >
            <FolderOpen size={12} /> Show export
          </button>
        )}
        {exported?.state === 'error' && (
          <span className="max-w-72 truncate text-[11px] text-rose-300" title={exported.error}>
            {exported.error}
          </span>
        )}
        <Button
          size="sm"
          disabled={!current || !total || exported?.state === 'busy'}
          title="Export these events as an Excel file (VOS's own export) to your Downloads folder"
          icon={
            exported?.state === 'busy' ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <Download size={12} />
            )
          }
          onClick={() => void exportNow()}
        >
          Export
        </Button>
      </div>

      <div
        className={cx(
          'min-h-0 flex-1 overflow-y-auto px-4 pb-6 transition-opacity',
          loading && res && 'opacity-60'
        )}
      >
        {ips === null && (
          <p className="py-4 text-sm text-slate-500">No robot matches these filters.</p>
        )}
        {res?.error && (
          <div className="mb-2 flex gap-1.5 rounded-md border border-rose-900/60 bg-rose-950/30 p-2 text-xs text-rose-200 selectable">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {res.error}
          </div>
        )}
        {!res && loading && (
          <p className="flex items-center gap-1.5 py-4 text-xs text-slate-500">
            <Loader2 size={12} className="animate-spin" /> Loading events from VOS…
          </p>
        )}
        {current && !res.error && events.length === 0 && (
          <p className="py-4 text-sm text-slate-500">
            No events match these filters in this window. Try a longer window or another event type.
          </p>
        )}

        {events.length > 0 && (
          <>
            <div className="sticky top-0 z-10 grid grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1fr)] gap-x-4 bg-slate-950 py-2 text-center text-[11px] uppercase tracking-wide text-slate-500">
              <span>Faults</span>
              <span>Time</span>
              <span>VOS operations / hardware</span>
            </div>
            <div className="relative">
              <div
                className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-800"
                aria-hidden
              />
              {rows.map(({ ev, wall, day, newDay }) => {
                const k = KIND[ev.kind]
                const card = <EventCard ev={ev} showRobot={showRobot} onOpenRobot={onOpenRobot} />
                return (
                  <div key={ev.id}>
                    {newDay && (
                      <div className="relative z-[1] my-2 flex justify-center">
                        <span className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-0.5 text-[11px] text-slate-400 tabular-nums">
                          {day}
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-[minmax(0,1fr)_8.5rem_minmax(0,1fr)] items-center gap-x-4 py-1.5">
                      <div>{k.left && card}</div>
                      <div className="relative z-[1] flex flex-col items-center">
                        <span
                          className="mb-1 h-2.5 w-2.5 rounded-full"
                          style={{ background: k.color, boxShadow: '0 0 0 2px #020617' }}
                        />
                        <span className="rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-center tabular-nums">
                          <span className="block text-xs font-semibold text-slate-100">
                            {wall.slice(11, 19)}
                            <span className="text-slate-500">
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
            <div ref={sentinel} className="flex justify-center py-3 text-[11px] text-slate-500">
              {hasMore ? (
                <Button size="sm" variant="ghost" disabled={loadingMore} onClick={loadMore}>
                  {loadingMore ? 'Loading…' : `Load more (${events.length} of ${total} shown)`}
                </Button>
              ) : (
                current && !res.error && 'End of the window'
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
  showRobot,
  onOpenRobot
}: {
  ev: VosEvent
  showRobot: boolean
  onOpenRobot?: (ip: string, time: number) => void
}): React.JSX.Element {
  const k = KIND[ev.kind]
  const Icon = k.icon
  const [logsOpen, setLogsOpen] = useState(false)
  const tag = ev.kind === 'hardware' ? (HARDWARE[ev.behavior] ?? ev.behavior) : ev.behavior
  const content =
    ev.content && ev.content !== '-' && ev.content !== ev.behavior && ev.content !== tag
      ? ev.content
      : ''
  const json = content ? jsonOf(content) : undefined
  return (
    <article className="rounded-md border border-slate-800 bg-slate-900/70 p-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded"
          style={{ background: `${k.color}26`, color: k.color }}
        >
          <Icon size={12} />
        </span>
        <span className="font-medium text-slate-100">{k.label}</span>
        {tag && (
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-200 selectable">
            {tag}
            {ev.count > 1 && <span className="text-slate-400"> × {ev.count}</span>}
          </span>
        )}
        <span className="flex-1" />
        {ev.x && ev.y && (
          <span className="inline-flex items-center gap-1 text-slate-500 tabular-nums">
            <MapPin size={11} />
            {ev.x}, {ev.y} mm
          </span>
        )}
        {ev.duration && <span className="text-slate-500">{ev.duration}</span>}
        {ev.kind === 'operation' && ev.operator && (
          <span className="text-slate-500">by {ev.operator}</span>
        )}
      </div>
      {content &&
        (json !== undefined ? (
          <details className="mt-1.5">
            <summary className="cursor-pointer text-[11px] text-slate-400">Details (JSON)</summary>
            <pre className="mt-1 max-h-60 overflow-auto rounded bg-slate-950/70 p-2 text-[11px] text-slate-300 selectable">
              {JSON.stringify(json, null, 2)}
            </pre>
          </details>
        ) : (
          <div className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap break-words rounded bg-slate-950/60 px-2 py-1 text-slate-300 selectable">
            {content}
          </div>
        ))}
      {ev.kind === 'fault' && ev.robotIp && (
        <div className="mt-1.5">
          <button
            className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
            title="The robot's own logs around this fault (as Robot Logs → Download)"
            onClick={() => setLogsOpen(true)}
          >
            <Download size={11} /> Download logs
          </button>
          {logsOpen && (
            <RobotLogsDialog
              target={{ ip: ev.robotIp }}
              label={ev.robotCode || ev.robotIp}
              at={localWall(ev.time)}
              onClose={() => setLogsOpen(false)}
            />
          )}
        </div>
      )}
      {showRobot && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-500">
          <span className="font-mono text-slate-300">{ev.robotCode || '—'}</span>
          {ev.robotIp && <span className="font-mono">{ev.robotIp}</span>}
          {(ev.robotType || ev.robotSubType) && (
            <span>{[ev.robotType, ev.robotSubType].filter(Boolean).join(' / ')}</span>
          )}
          {onOpenRobot && ev.robotIp && (
            <button
              className="ml-auto text-sky-400 hover:underline"
              title="Open this robot's error timeline at this moment"
              onClick={() => onOpenRobot(ev.robotIp, ev.time)}
            >
              Robot timeline →
            </button>
          )}
        </div>
      )}
    </article>
  )
}
