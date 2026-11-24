import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  GanttChart,
  History,
  List,
  Loader2,
  Network,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  X
} from 'lucide-react'
import type { VosErrorRange, VosFault, VosFleetRobot, VosRobot } from '../../../shared/types'
import { epochOfWall, faultStateLabel, msToWall, wallMsOf, wallToMs } from '../../../shared/vos'
import ErrorLogButton from '../components/ErrorLogButton'
import EventTrace from '../components/EventTrace'
import { WindowControls } from '../components/WindowControls'
import { HOUR, SPANS } from '../lib/window'
import ErrorTimeline, {
  COLOR_ACTIVE,
  COLOR_CLEARED,
  TimelineLegend
} from '../components/ErrorTimeline'
import { Button, Empty } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useSettings } from '../lib/hooks'
import { useNav } from '../lib/nav'

const ipcError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

const STATUS: Record<number, [string, string]> = {
  0: ['offline', 'bg-slate-500'],
  1: ['online', 'bg-emerald-400'],
  2: ['under repair', 'bg-amber-400']
}

/** A time to mark on a robot's timeline: the dump collection, or an event opened from the trace. */
interface Focus {
  /** Wall time "YYYY-MM-DD HH:mm:ss". */
  at: string
  label: string
  /** Button that puts it back in the window. */
  button: string
}

type Selection = { kind: 'fleet' } | { kind: 'robot'; robot: VosRobot; focus?: Focus }

/**
 * VOS errors: all robots' event trace (faults, VOS operations, hardware events), or one robot's
 * Error History on a timeline with error-log downloads. `robot` + `at`: opened from a dump, whose
 * collection time is marked.
 */
export default function VosErrorsPage({
  robot: initial,
  at
}: {
  robot?: VosRobot
  at?: string
}): React.JSX.Element {
  const settings = useSettings()
  const { go } = useNav()
  const [sel, setSel] = useState<Selection>(() =>
    initial
      ? {
          kind: 'robot',
          robot: initial,
          focus: at ? { at, label: 'dump collected', button: 'Dump time' } : undefined
        }
      : { kind: 'fleet' }
  )
  const [notice, setNotice] = useState('')

  /** From an event in the trace: that robot's timeline, centered on the event. */
  const openRobotAt = async (ip: string, time: number): Promise<void> => {
    setNotice('')
    try {
      const robot = (await api.vosRobots(ip)).find((r) => r.ip === ip)
      if (!robot) {
        setNotice(`VOS's robot list has no robot with IP ${ip}.`)
        return
      }
      const wall = msToWall(wallMsOf(new Date(time)))
      setSel({ kind: 'robot', robot, focus: { at: wall, label: 'event', button: 'Event time' } })
    } catch (e) {
      setNotice(ipcError(e))
    }
  }

  if (settings && !settings.vosServer.trim()) {
    return (
      <Empty icon={<History size={40} />} title="VOS is not connected">
        Connect VOS (Vehicle Operation Suit) in Settings to browse robots&apos; Error History and
        download their error logs.
        <div className="mt-3">
          <Button icon={<SettingsIcon size={14} />} onClick={() => go({ page: 'settings' })}>
            Set up VOS
          </Button>
        </div>
      </Empty>
    )
  }

  return (
    <div className="flex h-full">
      <RobotPicker
        initialQuery={initial ? initial.code || initial.vin : ''}
        fleet={sel.kind === 'fleet'}
        selected={sel.kind === 'robot' ? sel.robot : null}
        onFleet={() => setSel({ kind: 'fleet' })}
        onSelect={(robot) => setSel({ kind: 'robot', robot })}
      />
      <section className="flex min-w-0 flex-1 flex-col">
        {sel.kind === 'fleet' ? (
          <FleetEvents notice={notice} onOpenRobot={(ip, t) => void openRobotAt(ip, t)} />
        ) : (
          <ErrorHistory
            key={`${sel.robot.vin}|${sel.focus?.at ?? ''}`}
            robot={sel.robot}
            focus={sel.focus}
          />
        )}
      </section>
    </div>
  )
}

function RobotPicker({
  initialQuery,
  fleet,
  selected,
  onFleet,
  onSelect
}: {
  initialQuery: string
  fleet: boolean
  selected: VosRobot | null
  onFleet: () => void
  onSelect: (r: VosRobot) => void
}): React.JSX.Element {
  const [q, setQ] = useState(initialQuery)
  const [robots, setRobots] = useState<VosRobot[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const seq = useRef(0)

  useEffect(() => {
    const n = ++seq.current
    const t = setTimeout(
      () => {
        setBusy(true)
        api
          .vosRobots(q)
          .then((r) => {
            if (n !== seq.current) return
            setRobots(r)
            setError('')
          })
          .catch((e) => {
            if (n === seq.current) setError(ipcError(e))
          })
          .finally(() => {
            if (n === seq.current) setBusy(false)
          })
      },
      robots === null ? 0 : 300
    )
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, reload])

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800">
      <header className="space-y-2 border-b border-slate-800 px-3 py-3">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 text-lg font-semibold">VOS errors</h1>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            title="Reload the robot list"
            icon={<RefreshCw size={12} className={busy ? 'animate-spin' : ''} />}
            onClick={() => setReload((x) => x + 1)}
          />
        </div>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-2.5 text-slate-500" />
          <input
            className={cx(inputCls, 'pl-8')}
            placeholder="IP, robot code or VIN"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <button
          onClick={onFleet}
          className={cx(
            'flex w-full items-center gap-2.5 border-b border-slate-800 px-3 py-2.5 text-left',
            fleet ? 'bg-sky-950/40' : 'hover:bg-slate-900'
          )}
        >
          <Network size={16} className="shrink-0 text-slate-400" />
          <span className="min-w-0">
            <span className="block text-sm text-slate-100">All robots</span>
            <span className="block text-[11px] text-slate-500">
              Event trace: faults, operations, hardware
            </span>
          </span>
        </button>
        {error && (
          <div className="m-2 flex gap-1.5 rounded-md border border-rose-900/60 bg-rose-950/30 p-2 text-xs text-rose-200 selectable">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {error}
          </div>
        )}
        {robots === null && busy && (
          <p className="flex items-center gap-1.5 p-3 text-xs text-slate-500">
            <Loader2 size={12} className="animate-spin" /> Loading robots from VOS…
          </p>
        )}
        {robots?.length === 0 && (
          <p className="p-3 text-xs text-slate-500">No robot in VOS matches “{q}”.</p>
        )}
        {robots?.map((r) => {
          const [statusLabel, dot] = STATUS[r.status ?? -1] ?? ['', '']
          return (
            <button
              key={r.vin}
              onClick={() => onSelect(r)}
              className={cx(
                'block w-full border-b border-slate-800/70 px-3 py-2 text-left',
                selected?.vin === r.vin ? 'bg-sky-950/40' : 'hover:bg-slate-900'
              )}
            >
              <div className="flex items-center gap-2 text-sm">
                {dot && (
                  <span
                    className={cx('h-1.5 w-1.5 shrink-0 rounded-full', dot)}
                    title={statusLabel}
                  />
                )}
                <span className="truncate font-mono text-slate-100">{r.code || r.vin}</span>
                <span className="flex-1" />
                {r.type && <span className="truncate text-[11px] text-slate-500">{r.type}</span>}
              </div>
              <div className="flex gap-2 font-mono text-[11px] text-slate-500">
                {r.ip && <span>{r.ip}</span>}
                {r.code && <span className="truncate">{r.vin}</span>}
              </div>
            </button>
          )
        })}
        {robots && robots.length >= 100 && (
          <p className="p-3 text-[11px] text-slate-500">
            Showing the first 100. Search to narrow the list.
          </p>
        )}
      </div>
    </aside>
  )
}

const FLEET_SPANS: [string, number][] = [...SPANS, ['14 d', 336 * HOUR]]

/** All robots' event trace, filtered by robot category or one robot. */
function FleetEvents({
  notice,
  onOpenRobot
}: {
  notice: string
  onOpenRobot: (ip: string, time: number) => void
}): React.JSX.Element {
  const [now] = useState(() => wallMsOf(new Date()))
  const [span, setSpan] = useState(24 * HOUR)
  const [end, setEnd] = useState(now)
  const [reload, setReload] = useState(0)
  const [robots, setRobots] = useState<VosFleetRobot[]>([])
  const [robotsError, setRobotsError] = useState('')
  const [type, setType] = useState('')
  const [subType, setSubType] = useState('')
  const [ip, setIp] = useState('')

  useEffect(() => {
    let live = true
    api
      .vosFleetRobots()
      .then((r) => {
        if (live) setRobots(r)
      })
      .catch((e) => {
        if (live) setRobotsError(ipcError(e))
      })
    return () => {
      live = false
    }
  }, [reload])

  const uniq = (xs: (string | undefined)[]): string[] =>
    [...new Set(xs.filter((x): x is string => !!x))].sort()
  const types = uniq(robots.map((r) => r.type))
  const subTypes = uniq(robots.filter((r) => !type || r.type === type).map((r) => r.subType))
  const matching = robots.filter(
    (r) => (!type || r.type === type) && (!subType || r.subType === subType)
  )
  // as VOS: one robot, else the robots of the chosen categories, else all ([])
  const ips = useMemo((): string[] | null => {
    if (ip) return [ip]
    if (!type && !subType) return []
    const list = robots
      .filter((r) => (!type || r.type === type) && (!subType || r.subType === subType))
      .map((r) => r.ip)
    return list.length ? list : null
  }, [ip, type, subType, robots])

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-800 px-4 py-3">
        <div className="min-w-0">
          <div className="text-sm text-slate-100">All robots</div>
          <div className="text-[11px] text-slate-500">
            Faults, VOS operations and hardware events (e-stop, safety bumper, buttons) on one
            timeline, as VOS&apos;s Statistical Report → Event Trace
          </div>
        </div>
        <div className="flex-1" />
        <Button
          icon={<RefreshCw size={15} />}
          onClick={() => {
            setEnd(wallMsOf(new Date()))
            setReload((x) => x + 1)
          }}
        >
          Refresh
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2">
        <WindowControls
          span={span}
          end={end}
          now={now}
          spans={FLEET_SPANS}
          onSpan={setSpan}
          onEnd={setEnd}
        />
        <select
          className={cx(inputBase, 'max-w-40 py-1 text-xs')}
          value={type}
          title="Robot primary category"
          onChange={(e) => {
            setType(e.target.value)
            setSubType('')
            setIp('')
          }}
        >
          <option value="">All categories</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          className={cx(inputBase, 'max-w-40 py-1 text-xs')}
          value={subType}
          title="Robot secondary category"
          onChange={(e) => {
            setSubType(e.target.value)
            setIp('')
          }}
        >
          <option value="">All subcategories</option>
          {subTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          className={cx(inputBase, 'max-w-52 py-1 text-xs')}
          value={ip}
          title="Robot"
          onChange={(e) => setIp(e.target.value)}
        >
          <option value="">All robots{type || subType ? ` (${matching.length})` : ''}</option>
          {matching.map((r) => (
            <option key={r.ip} value={r.ip}>
              {r.code ? `${r.code} (${r.ip})` : r.ip}
            </option>
          ))}
        </select>
      </div>

      {(notice || robotsError) && (
        <div className="mx-4 mt-3 flex gap-1.5 rounded-md border border-rose-900/60 bg-rose-950/30 p-2 text-xs text-rose-200 selectable">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          {notice || `Robot list: ${robotsError}`}
        </div>
      )}

      <EventTrace
        ips={ips}
        from={epochOfWall(end - span)}
        to={epochOfWall(end)}
        reloadKey={reload}
        showRobot
        onOpenRobot={onOpenRobot}
      />
    </>
  )
}

const short = (ms: number): string => msToWall(ms).slice(5, 16)
const hhmmss = (ms: number): string => msToWall(ms).slice(11, 19)

type View = 'timeline' | 'events' | 'list'

const VIEWS: [View, string, typeof List][] = [
  ['timeline', 'Timeline', GanttChart],
  ['events', 'Events', Activity],
  ['list', 'List', List]
]

/**
 * A robot's errors in a time window: a timeline (default), its event trace (faults with VOS
 * operations and hardware events), or a list of the errors. The window starts around `focus`
 * when given, otherwise the last 24 h.
 */
function ErrorHistory({ robot, focus }: { robot: VosRobot; focus?: Focus }): React.JSX.Element {
  const atMs = wallToMs(focus?.at)
  const [now, setNow] = useState(() => wallMsOf(new Date()))
  const [span, setSpan] = useState(atMs !== null ? 6 * HOUR : 24 * HOUR)
  const [end, setEnd] = useState(() => (atMs !== null ? atMs + 2 * HOUR : wallMsOf(new Date())))
  const [view, setView] = useState<View>('timeline')
  const [search, setSearch] = useState('')
  const [keyword, setKeyword] = useState('')
  const [data, setData] = useState<VosErrorRange | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState<VosFault | null>(null)
  const fresh = useRef(false)
  const from = end - span
  const request = `${robot.vin}|${from}|${end}|${keyword}|${reload}`
  const [answered, setAnswered] = useState('')
  const busy = answered !== request

  useEffect(() => {
    let live = true
    const query = {
      vin: robot.vin,
      from: msToWall(from),
      to: msToWall(end),
      keyword,
      fresh: fresh.current
    }
    fresh.current = false
    api
      .vosErrorRange(query)
      .then((d) => {
        if (!live) return
        setData(d)
        setError('')
        setNow(wallMsOf(new Date()))
      })
      .catch((e) => {
        if (live) setError(ipcError(e))
      })
      .finally(() => {
        if (live) setAnswered(request)
      })
    return () => {
      live = false
    }
  }, [robot.vin, from, end, keyword, request])

  const markerShown = atMs !== null && atMs >= from && atMs <= end

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-800 px-4 py-3">
        <div className="min-w-0">
          <div className="font-mono text-sm text-slate-100">{robot.code || robot.vin}</div>
          <div className="flex gap-2 font-mono text-[11px] text-slate-500 selectable">
            <span>VIN {robot.vin}</span>
            {robot.ip && <span>{robot.ip}</span>}
            {robot.type && <span>{robot.type}</span>}
          </div>
        </div>
        <div className="flex-1" />
        <div className="flex rounded-md border border-slate-700 p-0.5">
          {VIEWS.map(([v, label, Icon]) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cx(
                'flex items-center gap-1.5 rounded px-2 py-1 text-xs',
                view === v ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-slate-200'
              )}
            >
              <Icon size={13} />
              {label}
            </button>
          ))}
        </div>
        <Button
          disabled={view !== 'events' && busy}
          icon={<RefreshCw size={15} className={view !== 'events' && busy ? 'animate-spin' : ''} />}
          onClick={() => {
            fresh.current = true
            setReload((x) => x + 1)
          }}
        >
          Refresh
        </Button>
      </header>

      {/* one filter row: the time window (all views) and the error search (timeline and list) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-2">
        <WindowControls span={span} end={end} now={now} onSpan={setSpan} onEnd={setEnd}>
          {atMs !== null && focus && (
            <Button
              size="sm"
              variant="ghost"
              title={`Put the ${focus.label} time back in the window`}
              onClick={() => setEnd(atMs + span / 3)}
            >
              {focus.button}
            </Button>
          )}
        </WindowControls>
        {view !== 'events' && (
          <form
            className="relative w-56"
            onSubmit={(e) => {
              e.preventDefault()
              setKeyword(search.trim())
            }}
          >
            <Search size={14} className="absolute left-2.5 top-2 text-slate-500" />
            <input
              className={cx(inputCls, 'py-1 pl-8 text-xs')}
              placeholder="Search errors (Enter)"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                if (!e.target.value.trim() && keyword) setKeyword('')
              }}
            />
          </form>
        )}
      </div>

      {view === 'events' ? (
        robot.ip ? (
          <EventTrace
            ips={[robot.ip]}
            from={epochOfWall(from)}
            to={epochOfWall(end)}
            reloadKey={reload}
            showRobot={false}
          />
        ) : (
          <p className="p-4 text-sm text-slate-500">
            VOS lists no IP for this robot, and its event trace is looked up by IP.
          </p>
        )
      ) : (
        <>
          {error && (
            <div className="mx-4 mt-3 flex gap-1.5 rounded-md border border-rose-900/60 bg-rose-950/30 p-2 text-xs text-rose-200 selectable">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-1 pt-2 text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5 tabular-nums">
              {busy && <Loader2 size={11} className="animate-spin" />}
              {data
                ? `${data.faults.length} error${data.faults.length === 1 ? '' : 's'}`
                : 'Loading'}{' '}
              from {short(from)} to {short(end)}
              {keyword && ` matching "${keyword}"`}
            </span>
            {view === 'timeline' && (
              <TimelineLegend marker={markerShown ? focus?.label : undefined} />
            )}
          </div>
          {data?.truncated && (
            <p className="px-4 pb-1 text-[11px] text-amber-300/80">
              VOS has more newer errors than the app pages through, so the start of this window may
              be missing. Search to narrow it down.
            </p>
          )}

          <div
            className={cx(
              'min-h-0 flex-1 overflow-y-auto transition-opacity',
              busy && data && 'opacity-60'
            )}
          >
            {!data && busy && (
              <p className="flex items-center gap-1.5 p-4 text-xs text-slate-500">
                <Loader2 size={12} className="animate-spin" /> Loading Error History from VOS…
              </p>
            )}
            {data && data.faults.length === 0 && (
              <p className="p-4 text-sm text-slate-500">
                {keyword
                  ? `No errors match "${keyword}" in this window.`
                  : 'VOS recorded no errors for this robot in this window.'}{' '}
                Try a longer window or move it earlier.
              </p>
            )}
            {data && data.faults.length > 0 && view === 'timeline' && (
              <ErrorTimeline
                faults={data.faults}
                from={from}
                to={end}
                now={now}
                marker={
                  atMs !== null && focus
                    ? { at: atMs, label: `${focus.label} ${hhmmss(atMs)}` }
                    : undefined
                }
                selected={selected}
                onSelect={setSelected}
              />
            )}
            {data && data.faults.length > 0 && view === 'list' && (
              <ErrorTable faults={data.faults} robot={robot} />
            )}
          </div>

          {selected && (
            <SelectedError robot={robot} fault={selected} onClose={() => setSelected(null)} />
          )}
        </>
      )}
    </>
  )
}

function SelectedError({
  robot,
  fault: f,
  onClose
}: {
  robot: VosRobot
  fault: VosFault
  onClose: () => void
}): React.JSX.Element {
  const active = f.state === 1 && !f.endTime
  const state = faultStateLabel(f.state)
  return (
    <footer className="flex items-start gap-3 border-t border-slate-800 bg-slate-900/70 px-4 py-2 text-xs">
      <span
        className="mt-1 h-2.5 w-4 shrink-0 rounded-[3px]"
        style={{ background: active ? COLOR_ACTIVE : COLOR_CLEARED }}
      />
      <div className="min-w-0 flex-1 selectable">
        <div className="flex flex-wrap items-center gap-x-2.5">
          <span className="font-mono text-slate-100">{f.code || '(no code)'}</span>
          <span className="font-mono text-slate-300 tabular-nums">
            {f.startTime?.slice(0, 19) ?? '?'} → {f.endTime?.slice(11, 19) ?? 'still active'}
          </span>
          {f.duration && <span className="text-slate-400">{f.duration}</span>}
          {f.level && (
            <span className="rounded bg-slate-800 px-1 text-[10px] text-slate-300">
              {/^\d+$/.test(f.level) ? `L${f.level}` : f.level}
            </span>
          )}
          {state && (
            <span
              className={cx('flex items-center gap-1', active ? 'text-rose-300' : 'text-slate-500')}
            >
              {active && <AlertTriangle size={11} />}
              {state}
            </span>
          )}
          {f.x && f.y && <span className="text-slate-500">at {`${f.x}, ${f.y}`}</span>}
        </div>
        {f.desc && <div className="text-slate-400">{f.desc}</div>}
      </div>
      <ErrorLogButton robot={robot} fault={f} />
      <button className="text-slate-500 hover:text-slate-200" aria-label="Close" onClick={onClose}>
        <X size={14} />
      </button>
    </footer>
  )
}

function ErrorTable({ faults, robot }: { faults: VosFault[]; robot: VosRobot }): React.JSX.Element {
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-slate-950 text-left text-[11px] uppercase tracking-wide text-slate-500">
        <tr>
          <th className="px-4 py-2 font-medium">Start</th>
          <th className="px-2 py-2 font-medium">End</th>
          <th className="px-2 py-2 font-medium">Code</th>
          <th className="px-2 py-2 font-medium">Description</th>
          <th className="px-2 py-2 font-medium">Level</th>
          <th className="px-2 py-2 font-medium">State</th>
          <th className="px-2 py-2 font-medium">Duration</th>
          <th className="px-2 py-2 font-medium">Position</th>
          <th className="px-2 py-2 font-medium">Error log</th>
        </tr>
      </thead>
      <tbody className="selectable">
        {faults.map((f, i) => (
          <tr
            key={`${f.logId ?? ''}|${f.code}|${f.startTime}|${i}`}
            className="border-t border-slate-800/70 align-top hover:bg-slate-900/60"
          >
            <td className="whitespace-nowrap px-4 py-1.5 font-mono text-slate-300">
              {f.startTime?.slice(0, 19) ?? '—'}
            </td>
            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-500">
              {f.endTime?.slice(0, 19) ?? ''}
            </td>
            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-100">
              {f.code || '—'}
            </td>
            <td className="px-2 py-1.5 text-slate-300">{f.desc}</td>
            <td className="px-2 py-1.5 text-slate-400">
              {f.level && (/^\d+$/.test(f.level) ? `L${f.level}` : f.level)}
            </td>
            <td className={cx('px-2 py-1.5', f.state === 1 ? 'text-rose-300' : 'text-slate-500')}>
              {faultStateLabel(f.state)}
            </td>
            <td className="whitespace-nowrap px-2 py-1.5 text-slate-400">{f.duration}</td>
            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-slate-500">
              {f.x && f.y ? `${f.x}, ${f.y}` : ''}
            </td>
            <td className="px-2 py-1">
              <ErrorLogButton robot={robot} fault={f} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
