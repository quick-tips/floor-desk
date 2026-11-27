import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Download,
  GanttChart,
  History,
  List,
  Loader2,
  MapPin,
  Network,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  X
} from 'lucide-react'
import {
  ALL_LOCATIONS,
  type VosErrorRange,
  type VosFault,
  type VosFleetRobot,
  type VosRobot
} from '../../../shared/types'
import {
  epochOfWall,
  faultStateLabel,
  msToWall,
  sameFault,
  wallMsOf,
  wallToMs
} from '../../../shared/vos'
import ErrorLogButton from '../components/ErrorLogButton'
import EventTrace from '../components/EventTrace'
import RobotLogsDialog from '../components/RobotLogsDialog'
import { WindowControls } from '../components/WindowControls'
import { HOUR, SPANS, useWindowEnd } from '../lib/window'
import ErrorTimeline, {
  COLOR_ACTIVE,
  COLOR_CLEARED,
  TimelineLegend
} from '../components/ErrorTimeline'
import { Button, Empty } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { activeLocationOf, api, useAutoRefresh, useSettings } from '../lib/hooks'
import { useNav } from '../lib/nav'
import { logsRobotOf } from '../lib/robot'

const ipcError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

const STATUS: Record<number, [string, string]> = {
  0: ['offline', 'bg-gray-400'],
  1: ['online', 'bg-green-500'],
  2: ['under repair', 'bg-amber-500']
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
 * collection time is marked. Every Settings → VOS → Auto refresh, the robot list reloads, and so
 * does a window that reaches the present (moving on with it), unless its event list is scrolled
 * down to older events.
 */
export default function VosErrorsPage({
  robot: initial,
  at
}: {
  robot?: VosRobot
  at?: string
}): React.JSX.Element {
  const settings = useSettings()
  const isAll = settings?.activeLocationId === ALL_LOCATIONS
  const activeLoc = activeLocationOf(settings)
  const refresh = settings?.vosRefreshSeconds ?? 0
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
      const robot = (await api.vosRobots(ip, activeLoc?.id)).find((r) => r.ip === ip)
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

  if (!settings) {
    return (
      <Empty icon={<Loader2 size={32} className="animate-spin" />} title="Loading VOS errors…" />
    )
  }

  if (isAll) {
    return (
      <Empty icon={<MapPin size={40} />} title="Choose a location for VOS errors">
        VOS connects to one site at a time. Pick a location to browse its robots and Error History.
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {settings.locations.map((loc) => (
            <Button
              key={loc.id}
              icon={<MapPin size={14} />}
              onClick={() => void api.setActiveLocation(loc.id)}
            >
              <span>{loc.name}</span>
              <span className="font-mono text-xs text-gray-500">
                {loc.vosServer.trim() || 'not set up'}
              </span>
            </Button>
          ))}
        </div>
      </Empty>
    )
  }

  if (!activeLoc || !activeLoc.vosServer.trim()) {
    return (
      <Empty
        icon={<History size={40} />}
        title={activeLoc ? `VOS is not connected for ${activeLoc.name}` : 'VOS is not connected'}
      >
        Connect VOS (Vehicle Operation Suit) in Locations to browse robots&apos; Error History and
        download their error logs.
        <div className="mt-3">
          <Button
            icon={<SettingsIcon size={14} />}
            onClick={() => go({ page: 'locations', locationId: activeLoc?.id })}
          >
            Set up VOS
          </Button>
        </div>
      </Empty>
    )
  }

  const locationId = activeLoc.id

  return (
    <div className="flex h-full">
      <RobotPicker
        locationId={locationId}
        locationName={settings.locations.length > 1 ? activeLoc.name : undefined}
        initialQuery={initial ? initial.code || initial.vin : ''}
        fleet={sel.kind === 'fleet'}
        selected={sel.kind === 'robot' ? sel.robot : null}
        refresh={refresh}
        onFleet={() => setSel({ kind: 'fleet' })}
        onSelect={(robot) => setSel({ kind: 'robot', robot })}
      />
      <section className="flex min-w-0 flex-1 flex-col">
        {sel.kind === 'fleet' ? (
          <FleetEvents
            locationId={locationId}
            notice={notice}
            refresh={refresh}
            onOpenRobot={(ip, t) => void openRobotAt(ip, t)}
          />
        ) : (
          <ErrorHistory
            key={`${sel.robot.vin}|${sel.focus?.at ?? ''}`}
            locationId={locationId}
            robot={sel.robot}
            focus={sel.focus}
            refresh={refresh}
          />
        )}
      </section>
    </div>
  )
}

function RobotPicker({
  locationId,
  locationName,
  initialQuery,
  fleet,
  selected,
  refresh,
  onFleet,
  onSelect
}: {
  locationId: string
  locationName?: string
  initialQuery: string
  fleet: boolean
  selected: VosRobot | null
  /** Auto refresh interval in seconds (0 = off). */
  refresh: number
  onFleet: () => void
  onSelect: (r: VosRobot) => void
}): React.JSX.Element {
  const [q, setQ] = useState(initialQuery)
  const [robots, setRobots] = useState<VosRobot[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const seq = useRef(0)

  // the online / offline dots
  useAutoRefresh(refresh, () => setReload((x) => x + 1))

  useEffect(() => {
    const n = ++seq.current
    const t = setTimeout(
      () => {
        setBusy(true)
        api
          .vosRobots(q, locationId)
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
  }, [q, reload, locationId])

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-gray-200">
      <header className="space-y-2 border-b border-gray-200 px-3 py-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold leading-tight">VOS errors</h1>
            {locationName && (
              <div className="truncate text-xs text-gray-500">{locationName}</div>
            )}
          </div>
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
          <Search size={14} className="absolute left-2.5 top-2.5 text-gray-500" />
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
            'flex w-full items-center gap-2.5 border-b border-gray-200 px-3 py-2.5 text-left',
            fleet ? 'bg-brand-50' : 'hover:bg-gray-100'
          )}
        >
          <Network size={16} className="shrink-0 text-gray-600" />
          <span className="min-w-0">
            <span className="block text-sm text-gray-800">All robots</span>
            <span className="block text-[11px] text-gray-500">
              Event trace: faults, operations, hardware
            </span>
          </span>
        </button>
        {error && (
          <div className="m-2 flex gap-1.5 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 selectable">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {error}
          </div>
        )}
        {robots === null && busy && (
          <p className="flex items-center gap-1.5 p-3 text-xs text-gray-500">
            <Loader2 size={12} className="animate-spin" /> Loading robots from VOS…
          </p>
        )}
        {robots?.length === 0 && (
          <p className="p-3 text-xs text-gray-500">No robot in VOS matches “{q}”.</p>
        )}
        {robots?.map((r) => {
          const [statusLabel, dot] = STATUS[r.status ?? -1] ?? ['', '']
          return (
            <button
              key={r.vin}
              onClick={() => onSelect(r)}
              className={cx(
                'block w-full border-b border-gray-200 px-3 py-2 text-left',
                selected?.vin === r.vin ? 'bg-brand-50' : 'hover:bg-gray-100'
              )}
            >
              <div className="flex items-center gap-2 text-sm">
                {dot && (
                  <span
                    className={cx('h-1.5 w-1.5 shrink-0 rounded-full', dot)}
                    title={statusLabel}
                  />
                )}
                <span className="truncate font-mono text-gray-800">{r.code || r.vin}</span>
                <span className="flex-1" />
                {r.type && <span className="truncate text-[11px] text-gray-500">{r.type}</span>}
              </div>
              <div className="flex gap-2 font-mono text-[11px] text-gray-500">
                {r.ip && <span>{r.ip}</span>}
                {r.code && <span className="truncate">{r.vin}</span>}
              </div>
            </button>
          )
        })}
        {robots && robots.length >= 100 && (
          <p className="p-3 text-[11px] text-gray-500">
            Showing the first 100. Search to narrow the list.
          </p>
        )}
      </div>
    </aside>
  )
}

const FLEET_SPANS: [string, number][] = [...SPANS, ['14 d', 336 * HOUR]]

const sortNatural = (xs: string[]): string[] =>
  [...xs].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))

/** All robots' event trace, filtered by bot kind (e.g. M5, C56), robot category or one robot. */
function FleetEvents({
  locationId,
  notice,
  refresh,
  onOpenRobot
}: {
  locationId: string
  notice: string
  /** Auto refresh interval in seconds (0 = off). */
  refresh: number
  onOpenRobot: (ip: string, time: number) => void
}): React.JSX.Element {
  const [now, setNow] = useState(() => wallMsOf(new Date()))
  const [span, setSpan] = useState(24 * HOUR)
  const { end, live, setEnd, catchUp } = useWindowEnd(() => wallMsOf(new Date()))
  const [reload, setReload] = useState(0)
  const [tick, setTick] = useState(0)
  const browsing = useRef(false)
  const [robots, setRobots] = useState<VosFleetRobot[]>([])
  const [robotsError, setRobotsError] = useState('')
  const [kinds, setKinds] = useState<string[]>([])
  const [type, setType] = useState('')
  const [subType, setSubType] = useState('')
  const [ip, setIp] = useState('')

  useAutoRefresh(refresh, () => {
    if (!live || browsing.current) return
    setNow(wallMsOf(new Date()))
    catchUp()
    setTick((x) => x + 1)
  })

  useEffect(() => {
    let live = true
    api
      .vosFleetRobots(locationId)
      .then((r) => {
        if (live) setRobots(r)
      })
      .catch((e) => {
        if (live) setRobotsError(ipcError(e))
      })
    return () => {
      live = false
    }
  }, [reload, locationId])

  const uniq = (xs: (string | undefined)[]): string[] =>
    sortNatural([...new Set(xs.filter((x): x is string => !!x))])

  const kindCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of robots) if (r.kind) m.set(r.kind, (m.get(r.kind) ?? 0) + 1)
    return m
  }, [robots])
  const allKinds = useMemo(() => sortNatural([...kindCounts.keys()]), [kindCounts])
  const activeKinds = useMemo(() => kinds.filter((k) => kindCounts.has(k)), [kinds, kindCounts])
  const byKind = useMemo(
    () =>
      activeKinds.length === 0
        ? robots
        : robots.filter((r) => !!r.kind && activeKinds.includes(r.kind)),
    [robots, activeKinds]
  )
  const types = useMemo(() => uniq(byKind.map((r) => r.type)), [byKind])
  const effType = types.includes(type) ? type : ''
  const subTypes = useMemo(
    () => uniq(byKind.filter((r) => !effType || r.type === effType).map((r) => r.subType)),
    [byKind, effType]
  )
  const effSubType = subTypes.includes(subType) ? subType : ''
  const matching = useMemo(
    () =>
      [
        ...byKind.filter(
          (r) => (!effType || r.type === effType) && (!effSubType || r.subType === effSubType)
        )
      ].sort((a, b) =>
        (a.code ?? a.ip).localeCompare(b.code ?? b.ip, undefined, {
          numeric: true,
          sensitivity: 'base'
        })
      ),
    [byKind, effType, effSubType]
  )
  const effIp = matching.some((r) => r.ip === ip) ? ip : ''

  const pickKind = (k: string, multi: boolean): void => {
    if (!k) {
      setKinds([])
    } else if (multi) {
      setKinds(activeKinds.includes(k) ? activeKinds.filter((x) => x !== k) : [...activeKinds, k])
    } else {
      setKinds(activeKinds.length === 1 && activeKinds[0] === k ? [] : [k])
    }
    setIp('')
  }

  // as VOS: one robot, else the robots of the chosen kind / categories, else all ([])
  const ips = useMemo((): string[] | null => {
    if (effIp) return [effIp]
    if (activeKinds.length === 0 && !effType && !effSubType) return []
    const list = matching.map((r) => r.ip)
    return list.length ? list : null
  }, [effIp, activeKinds.length, effType, effSubType, matching])

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-200 px-4 py-3">
        <div className="min-w-0">
          <div className="text-sm text-gray-800">All robots</div>
          <div className="text-[11px] text-gray-500">
            Faults, VOS operations and hardware events (e-stop, safety bumper, buttons) on one
            timeline, as VOS&apos;s Statistical Report → Event Trace
          </div>
        </div>
        <div className="flex-1" />
        <Button
          icon={<RefreshCw size={15} />}
          onClick={() => {
            const t = wallMsOf(new Date())
            setNow(t)
            setEnd(t)
            setReload((x) => x + 1)
          }}
        >
          Refresh
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-2">
        <WindowControls
          span={span}
          end={end}
          now={now}
          spans={FLEET_SPANS}
          onSpan={setSpan}
          onEnd={setEnd}
        />
        {allKinds.length > 0 &&
          (allKinds.length <= 6 ? (
            <div
              className="flex rounded-md border border-gray-300 p-0.5"
              role="group"
              aria-label="Bot kind"
            >
              <button
                type="button"
                onClick={() => pickKind('', false)}
                className={cx(
                  'rounded px-2 py-0.5 text-xs',
                  activeKinds.length === 0
                    ? 'bg-brand-500 text-white'
                    : 'text-gray-600 hover:text-gray-800'
                )}
              >
                All kinds
              </button>
              {allKinds.map((k) => {
                const on = activeKinds.includes(k)
                const n = kindCounts.get(k) ?? 0
                return (
                  <button
                    key={k}
                    type="button"
                    title={`${k} (${n} robot${n === 1 ? '' : 's'}) — ${api.platform === 'darwin' ? '⌘-click' : 'Ctrl-click'} to pick several`}
                    onClick={(e) => pickKind(k, e.ctrlKey || e.metaKey)}
                    className={cx(
                      'flex items-center gap-1 rounded px-2 py-0.5 text-xs tabular-nums',
                      on ? 'bg-brand-500 text-white' : 'text-gray-600 hover:text-gray-800'
                    )}
                  >
                    <span className="font-mono">{k}</span>
                    <span className={on ? 'text-white/80' : 'text-gray-400'}>{n}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <select
              className={cx(inputBase, 'max-w-40 py-1 text-xs')}
              value={activeKinds[0] ?? ''}
              title="Bot kind"
              onChange={(e) => pickKind(e.target.value, false)}
            >
              <option value="">All kinds</option>
              {allKinds.map((k) => (
                <option key={k} value={k}>
                  {k} ({kindCounts.get(k) ?? 0})
                </option>
              ))}
            </select>
          ))}
        <select
          className={cx(inputBase, 'max-w-40 py-1 text-xs')}
          value={effType}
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
          value={effSubType}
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
          value={effIp}
          title="Robot"
          onChange={(e) => setIp(e.target.value)}
        >
          <option value="">
            All robots
            {activeKinds.length > 0 || effType || effSubType ? ` (${matching.length})` : ''}
          </option>
          {matching.map((r) => (
            <option key={r.ip} value={r.ip}>
              {r.code ? `${r.code} (${r.ip})` : r.ip}
            </option>
          ))}
        </select>
      </div>

      {(notice || robotsError) && (
        <div className="mx-4 mt-3 flex gap-1.5 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 selectable">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          {notice || `Robot list: ${robotsError}`}
        </div>
      )}

      <EventTrace
        locationId={locationId}
        ips={ips}
        from={epochOfWall(end - span)}
        to={epochOfWall(end)}
        reloadKey={reload}
        refreshKey={tick}
        showRobot
        onOpenRobot={onOpenRobot}
        onBrowsing={(b) => (browsing.current = b)}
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
function ErrorHistory({
  locationId,
  robot,
  focus,
  refresh
}: {
  locationId: string
  robot: VosRobot
  focus?: Focus
  /** Auto refresh interval in seconds (0 = off). */
  refresh: number
}): React.JSX.Element {
  const atMs = wallToMs(focus?.at)
  const [now, setNow] = useState(() => wallMsOf(new Date()))
  const [span, setSpan] = useState(atMs !== null ? 6 * HOUR : 24 * HOUR)
  const { end, live, setEnd, catchUp } = useWindowEnd(() =>
    atMs !== null ? atMs + 2 * HOUR : wallMsOf(new Date())
  )
  const [view, setView] = useState<View>('timeline')
  const [search, setSearch] = useState('')
  const [keyword, setKeyword] = useState('')
  const [data, setData] = useState<VosErrorRange | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [tick, setTick] = useState(0)
  const [selected, setSelected] = useState<VosFault | null>(null)
  /** The robot's own logs to download: around this time, for these fault codes. */
  const [logs, setLogs] = useState<{ at: string; codes?: string; event?: string } | null>(null)
  const fresh = useRef(false)
  const browsing = useRef(false)
  const from = end - span
  const request = `${robot.vin}|${from}|${end}|${keyword}|${reload}|${tick}`
  const [answered, setAnswered] = useState({ request: '', tick: 0 })
  const busy = answered.request !== request
  /** An auto refresh is loading: the errors on screen stay as they are meanwhile. */
  const quiet = answered.tick !== tick

  useAutoRefresh(refresh, () => {
    // a load still running (VOS can take long to page back) is not started over
    if (!live || busy || (view === 'events' && browsing.current)) return
    fresh.current = true
    catchUp()
    setTick((x) => x + 1)
  })

  useEffect(() => {
    let current = true
    const query = {
      locationId,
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
        if (!current) return
        setData(d)
        setError('')
        setNow(wallMsOf(new Date()))
        // the selected error as it is now (e.g. recovered meanwhile)
        setSelected((s) => (s && d.faults.find((f) => sameFault(f) === sameFault(s))) ?? s)
      })
      .catch((e) => {
        if (current) setError(ipcError(e))
      })
      .finally(() => {
        if (current) setAnswered({ request, tick })
      })
    return () => {
      current = false
    }
  }, [locationId, robot.vin, from, end, keyword, request, tick])

  const markerShown = atMs !== null && atMs >= from && atMs <= end

  return (
    <>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-200 px-4 py-3">
        <div className="min-w-0">
          <div className="font-mono text-sm text-gray-800">{robot.code || robot.vin}</div>
          <div className="flex gap-2 font-mono text-[11px] text-gray-500 selectable">
            <span>VIN {robot.vin}</span>
            {robot.ip && <span>{robot.ip}</span>}
            {robot.type && <span>{robot.type}</span>}
          </div>
        </div>
        <div className="flex-1" />
        <Button
          icon={<Download size={15} />}
          title={`The robot's own logs around a time you pick (default: ${focus ? `the ${focus.label} time` : 'now'}), as Robot Logs → Download; optionally analyzed as soon as they arrive`}
          onClick={() => setLogs({ at: focus?.at ?? msToWall(wallMsOf(new Date())) })}
        >
          Download logs
        </Button>
        <div className="flex rounded-md border border-gray-300 p-0.5">
          {VIEWS.map(([v, label, Icon]) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cx(
                'flex items-center gap-1.5 rounded px-2 py-1 text-xs',
                view === v ? 'bg-brand-500 text-white' : 'text-gray-600 hover:text-gray-800'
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
            catchUp()
            setReload((x) => x + 1)
          }}
        >
          Refresh
        </Button>
      </header>

      {/* one filter row: the time window (all views) and the error search (timeline and list) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-2">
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
            <Search size={14} className="absolute left-2.5 top-2 text-gray-500" />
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
            locationId={locationId}
            ips={[robot.ip]}
            from={epochOfWall(from)}
            to={epochOfWall(end)}
            reloadKey={reload}
            refreshKey={tick}
            showRobot={false}
            onBrowsing={(b) => (browsing.current = b)}
          />
        ) : (
          <p className="p-4 text-sm text-gray-500">
            VOS lists no IP for this robot, and its event trace is looked up by IP.
          </p>
        )
      ) : (
        <>
          {error && (
            <div className="mx-4 mt-3 flex gap-1.5 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700 selectable">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-1 pt-2 text-[11px] text-gray-500">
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
            <p className="px-4 pb-1 text-[11px] text-amber-700">
              VOS has more newer errors than the app pages through, so the start of this window may
              be missing. Search to narrow it down.
            </p>
          )}

          <div
            className={cx(
              'min-h-0 flex-1 overflow-y-auto transition-opacity',
              busy && data && !quiet && 'opacity-60'
            )}
          >
            {!data && busy && (
              <p className="flex items-center gap-1.5 p-4 text-xs text-gray-500">
                <Loader2 size={12} className="animate-spin" /> Loading Error History from VOS…
              </p>
            )}
            {data && data.faults.length === 0 && (
              <p className="p-4 text-sm text-gray-500">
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
              <ErrorTable faults={data.faults} robot={robot} locationId={locationId} />
            )}
          </div>

          {selected && (
            <SelectedError
              robot={robot}
              locationId={locationId}
              fault={selected}
              onLogs={(f) =>
                setLogs({
                  at: f.startTime?.slice(0, 19) ?? msToWall(now),
                  codes: f.code,
                  event: `Error ${f.code || '(no code)'}${f.desc ? ` "${f.desc}"` : ''} on ${robot.code || robot.vin}, ${f.startTime ?? '?'} → ${f.endTime ?? 'still active'}`
                })
              }
              onClose={() => setSelected(null)}
            />
          )}
        </>
      )}

      {logs && (
        <RobotLogsDialog
          robot={logsRobotOf(robot)}
          locationId={locationId}
          at={logs.at}
          faultCodes={logs.codes}
          event={logs.event}
          onClose={() => setLogs(null)}
        />
      )}
    </>
  )
}

function SelectedError({
  robot,
  locationId,
  fault: f,
  onLogs,
  onClose
}: {
  robot: VosRobot
  locationId: string
  fault: VosFault
  /** Download the robot's own logs around this error. */
  onLogs: (f: VosFault) => void
  onClose: () => void
}): React.JSX.Element {
  const active = f.state === 1 && !f.endTime
  const state = faultStateLabel(f.state)
  return (
    <footer className="flex items-start gap-3 border-t border-gray-200 bg-gray-50 px-4 py-2 text-xs">
      <span
        className="mt-1 h-2.5 w-4 shrink-0 rounded-[3px]"
        style={{ background: active ? COLOR_ACTIVE : COLOR_CLEARED }}
      />
      <div className="min-w-0 flex-1 selectable">
        <div className="flex flex-wrap items-center gap-x-2.5">
          <span className="font-mono text-gray-800">{f.code || '(no code)'}</span>
          <span className="font-mono text-gray-700 tabular-nums">
            {f.startTime?.slice(0, 19) ?? '?'} → {f.endTime?.slice(11, 19) ?? 'still active'}
          </span>
          {f.duration && <span className="text-gray-600">{f.duration}</span>}
          {f.level && (
            <span className="rounded bg-gray-100 px-1 text-[10px] text-gray-700">
              {/^\d+$/.test(f.level) ? `L${f.level}` : f.level}
            </span>
          )}
          {state && (
            <span
              className={cx('flex items-center gap-1', active ? 'text-red-600' : 'text-gray-500')}
            >
              {active && <AlertTriangle size={11} />}
              {state}
            </span>
          )}
          {f.x && f.y && <span className="text-gray-500">at {`${f.x}, ${f.y}`}</span>}
        </div>
        {f.desc && <div className="text-gray-600">{f.desc}</div>}
      </div>
      <ErrorLogButton robot={robot} fault={f} locationId={locationId} />
      {f.startTime && (
        <button
          className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] text-brand-600 hover:bg-gray-100"
          title="The robot's own logs around this error's start (as Robot Logs → Download), and analyze them"
          onClick={() => onLogs(f)}
        >
          <Download size={12} />
          Robot logs
        </button>
      )}
      <button className="text-gray-500 hover:text-gray-800" aria-label="Close" onClick={onClose}>
        <X size={14} />
      </button>
    </footer>
  )
}

function ErrorTable({
  faults,
  robot,
  locationId
}: {
  faults: VosFault[]
  robot: VosRobot
  locationId: string
}): React.JSX.Element {
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-gray-100 text-left text-[11px] uppercase tracking-wide text-gray-500">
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
            className="border-t border-gray-200 align-top hover:bg-gray-50"
          >
            <td className="whitespace-nowrap px-4 py-1.5 font-mono text-gray-700">
              {f.startTime?.slice(0, 19) ?? '—'}
            </td>
            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-gray-500">
              {f.endTime?.slice(0, 19) ?? ''}
            </td>
            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-gray-800">
              {f.code || '—'}
            </td>
            <td className="px-2 py-1.5 text-gray-700">{f.desc}</td>
            <td className="px-2 py-1.5 text-gray-600">
              {f.level && (/^\d+$/.test(f.level) ? `L${f.level}` : f.level)}
            </td>
            <td className={cx('px-2 py-1.5', f.state === 1 ? 'text-red-600' : 'text-gray-500')}>
              {faultStateLabel(f.state)}
            </td>
            <td className="whitespace-nowrap px-2 py-1.5 text-gray-600">{f.duration}</td>
            <td className="whitespace-nowrap px-2 py-1.5 font-mono text-gray-500">
              {f.x && f.y ? `${f.x}, ${f.y}` : ''}
            </td>
            <td className="px-2 py-1">
              <ErrorLogButton robot={robot} fault={f} locationId={locationId} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
