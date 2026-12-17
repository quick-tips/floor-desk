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
import { usePaneWidth } from '../components/PaneResizer'
import RobotLogsDialog from '../components/RobotLogsDialog'
import { WindowControls } from '../components/WindowControls'
import { HOUR, SPANS, useWindowEnd } from '../lib/window'
import ErrorTimeline, {
  COLOR_ACTIVE,
  COLOR_CLEARED,
  TimelineLegend
} from '../components/ErrorTimeline'
import { Button, Empty, SegmentedControl } from '../components/ui'
import { cx, inputBase, searchInputCls } from '../lib/cls'
import { activeLocationOf, api, useAutoRefresh, useSettings } from '../lib/hooks'
import { useNav } from '../lib/nav'
import { logsRobotOf } from '../lib/robot'
import { ipcError } from '../lib/format'
import { t, tl, tp } from '../lib/i18n'

const STATUS: Record<number, [string, string]> = {
  0: [tl('offline'), 'bg-gray-300'],
  1: [tl('online'), 'bg-emerald-500'],
  2: [tl('under repair'), 'bg-amber-500']
}

/** A time to mark on a robot's timeline: the dump collection, or an event opened from the trace. */
interface Focus {
  /** Wall time "YYYY-MM-DD HH:mm:ss". */
  at: string
  /** Shown with t(), as `button`. */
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
          focus: at ? { at, label: tl('dump collected'), button: tl('Dump time') } : undefined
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
        setNotice(t("VOS's robot list has no robot with IP {ip}.", { ip }))
        return
      }
      const wall = msToWall(wallMsOf(new Date(time)))
      setSel({
        kind: 'robot',
        robot,
        focus: { at: wall, label: tl('event'), button: tl('Event time') }
      })
    } catch (e) {
      setNotice(ipcError(e))
    }
  }

  if (!settings) {
    return (
      <Empty
        icon={<Loader2 size={28} className="animate-spin" />}
        title={t('Loading VOS errors…')}
      />
    )
  }

  if (isAll) {
    return (
      <Empty
        icon={<MapPin size={30} strokeWidth={1.6} />}
        title={t('Choose a location for VOS errors')}
      >
        {t(
          'VOS connects to one site at a time. Pick a location to browse its robots and Error History.'
        )}
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {settings.locations.map((loc) => (
            <Button
              key={loc.id}
              icon={<MapPin size={13} />}
              onClick={() => void api.setActiveLocation(loc.id)}
            >
              <span>{loc.name}</span>
              <span className="font-mono text-[11.5px] text-gray-400">
                {loc.vosServer.trim() || t('not set up')}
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
        icon={<History size={30} strokeWidth={1.6} />}
        title={
          activeLoc
            ? t('VOS is not connected for {name}', { name: activeLoc.name })
            : t('VOS is not connected')
        }
      >
        {t(
          "Connect VOS (Vehicle Operation Suit) in Locations to browse robots' Error History and download their error logs."
        )}
        <div className="mt-3">
          <Button
            variant="primary"
            icon={<SettingsIcon size={13} />}
            onClick={() => go({ page: 'locations', locationId: activeLoc?.id })}
          >
            {t('Set up VOS')}
          </Button>
        </div>
      </Empty>
    )
  }

  const locationId = activeLoc.id

  return (
    <div className="flex h-full bg-white">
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
      <section className="flex min-w-0 flex-1 flex-col bg-white">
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
  const list = usePaneWidth('vos-robots', { def: 288, min: 220, max: 520 })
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
    <aside
      style={{ width: list.width }}
      className="relative flex shrink-0 flex-col border-r border-black/[0.08] bg-canvas"
    >
      <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="text-[15px] font-semibold leading-tight tracking-[-0.015em] text-gray-900">
              {t('VOS errors')}
            </h1>
            {locationName && (
              <div className="truncate text-[11.5px] text-gray-500">{locationName}</div>
            )}
          </div>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 px-0"
            disabled={busy}
            title={t('Reload the robot list')}
            icon={<RefreshCw size={12} className={busy ? 'animate-spin' : ''} />}
            onClick={() => setReload((x) => x + 1)}
          />
        </div>
        <div className="relative">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-2.5 text-gray-400"
          />
          <input
            className={cx(searchInputCls, 'h-8 py-1')}
            placeholder={t('IP, robot code or VIN')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </header>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
        <button
          onClick={onFleet}
          className={cx(
            'flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors',
            fleet
              ? 'bg-brand-500/[0.12] shadow-[inset_0_0_0_0.5px_rgba(245,108,0,0.18)]'
              : 'hover:bg-black/[0.045]'
          )}
        >
          <span
            className={cx(
              'flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px]',
              fleet ? 'bg-brand-500/15 text-brand-600' : 'bg-black/[0.05] text-gray-500'
            )}
          >
            <Network size={14} />
          </span>
          <span className="min-w-0">
            <span
              className={cx(
                'block text-[13px]',
                fleet ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
              )}
            >
              {t('All robots')}
            </span>
            <span className="block truncate text-[11px] text-gray-500">
              {t('Event trace: faults, operations, hardware')}
            </span>
          </span>
        </button>

        <div className="my-1.5 border-t border-black/[0.06]" />

        {error && (
          <div className="selectable flex gap-1.5 rounded-[8px] border border-red-500/20 bg-red-500/[0.06] p-2.5 text-[12px] text-red-700">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" />
            {error}
          </div>
        )}
        {robots === null && busy && (
          <p className="flex items-center gap-1.5 p-2.5 text-[12px] text-gray-500">
            <Loader2 size={12} className="animate-spin text-brand-500" />{' '}
            {t('Loading robots from VOS…')}
          </p>
        )}
        {robots?.length === 0 && (
          <p className="p-2.5 text-[12px] text-gray-500">
            {t('No robot in VOS matches “{q}”.', { q })}
          </p>
        )}
        {robots?.map((r) => {
          const [statusLabel, dot] = STATUS[r.status ?? -1] ?? ['', '']
          const isSelected = selected?.vin === r.vin
          return (
            <button
              key={r.vin}
              onClick={() => onSelect(r)}
              className={cx(
                'block w-full rounded-[8px] px-2.5 py-2 text-left transition-colors',
                isSelected
                  ? 'bg-brand-500/[0.12] shadow-[inset_0_0_0_0.5px_rgba(245,108,0,0.18)]'
                  : 'hover:bg-black/[0.045]'
              )}
            >
              <div className="flex items-center gap-2 text-[13px]">
                {dot && (
                  <span
                    className={cx('h-2 w-2 shrink-0 rounded-full', dot)}
                    title={statusLabel && t(statusLabel)}
                  />
                )}
                <span
                  className={cx(
                    'truncate font-mono text-[12.5px]',
                    isSelected ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
                  )}
                >
                  {r.code || r.vin}
                </span>
                <span className="flex-1" />
                {r.type && <span className="truncate text-[11px] text-gray-400">{r.type}</span>}
              </div>
              <div className="mt-0.5 flex gap-2 pl-4 font-mono text-[11px] text-gray-500">
                {r.ip && <span>{r.ip}</span>}
                {r.code && <span className="truncate text-gray-400">{r.vin}</span>}
              </div>
            </button>
          )
        })}
        {robots && robots.length >= 100 && (
          <p className="p-2.5 text-[11px] text-gray-400">
            {t('Showing the first 100. Search to narrow the list.')}
          </p>
        )}
      </div>
      {list.handle}
    </aside>
  )
}

const FLEET_SPANS: [string, number][] = [...SPANS, [tl('14 d'), 336 * HOUR]]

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
      <header className="app-drag flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-black/[0.08] bg-white/90 px-4 py-2.5 backdrop-blur-xl">
        <div className="min-w-0">
          <div className="text-[14.5px] font-semibold tracking-[-0.015em] text-gray-900">
            {t('All robots')}
          </div>
          <div className="text-[11.5px] text-gray-500">
            {t(
              "Faults, VOS operations and hardware events (e-stop, safety bumper, buttons) on one timeline, as VOS's Statistical Report → Event Trace"
            )}
          </div>
        </div>
        <div className="flex-1" />
        <Button
          size="sm"
          icon={<RefreshCw size={13} />}
          onClick={() => {
            const t = wallMsOf(new Date())
            setNow(t)
            setEnd(t)
            setReload((x) => x + 1)
          }}
        >
          {t('Refresh')}
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.07] bg-canvas/60 px-4 py-2">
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
              className="inline-flex items-center rounded-[8px] bg-black/[0.06] p-[2px]"
              role="group"
              aria-label={t('Bot kind')}
            >
              <button
                type="button"
                onClick={() => pickKind('', false)}
                className={cx(
                  'rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium transition-[background-color,color,box-shadow]',
                  activeKinds.length === 0
                    ? 'bg-white text-gray-900 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)]'
                    : 'text-gray-600 hover:text-gray-900'
                )}
              >
                {t('All kinds')}
              </button>
              {allKinds.map((k) => {
                const on = activeKinds.includes(k)
                const n = kindCounts.get(k) ?? 0
                return (
                  <button
                    key={k}
                    type="button"
                    title={tp(
                      n,
                      '{kind} ({n} robot) — {click} to pick several',
                      '{kind} ({n} robots) — {click} to pick several',
                      { kind: k, click: api.platform === 'darwin' ? t('⌘-click') : t('Ctrl-click') }
                    )}
                    onClick={(e) => pickKind(k, e.ctrlKey || e.metaKey)}
                    className={cx(
                      'flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11.5px] font-medium tabular-nums transition-[background-color,color,box-shadow]',
                      on
                        ? 'bg-white text-brand-700 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)]'
                        : 'text-gray-600 hover:text-gray-900'
                    )}
                  >
                    <span className="font-mono">{k}</span>
                    <span className={on ? 'text-brand-500' : 'text-gray-400'}>{n}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <select
              className={cx(inputBase, 'h-7 max-w-40 py-0.5 text-[12px]')}
              value={activeKinds[0] ?? ''}
              title={t('Bot kind')}
              onChange={(e) => pickKind(e.target.value, false)}
            >
              <option value="">{t('All kinds')}</option>
              {allKinds.map((k) => (
                <option key={k} value={k}>
                  {k} ({kindCounts.get(k) ?? 0})
                </option>
              ))}
            </select>
          ))}
        <select
          className={cx(inputBase, 'h-7 max-w-40 py-0.5 text-[12px]')}
          value={effType}
          title={t('Robot primary category')}
          onChange={(e) => {
            setType(e.target.value)
            setSubType('')
            setIp('')
          }}
        >
          <option value="">{t('All categories')}</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          className={cx(inputBase, 'h-7 max-w-40 py-0.5 text-[12px]')}
          value={effSubType}
          title={t('Robot secondary category')}
          onChange={(e) => {
            setSubType(e.target.value)
            setIp('')
          }}
        >
          <option value="">{t('All subcategories')}</option>
          {subTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          className={cx(inputBase, 'h-7 max-w-52 py-0.5 text-[12px]')}
          value={effIp}
          title={t('Robot')}
          onChange={(e) => setIp(e.target.value)}
        >
          <option value="">
            {activeKinds.length > 0 || effType || effSubType
              ? t('All robots ({n})', { n: matching.length })
              : t('All robots')}
          </option>
          {matching.map((r) => (
            <option key={r.ip} value={r.ip}>
              {r.code ? `${r.code} (${r.ip})` : r.ip}
            </option>
          ))}
        </select>
      </div>

      {(notice || robotsError) && (
        <div className="selectable mx-4 mt-3 flex gap-1.5 rounded-[9px] border border-red-500/20 bg-red-500/[0.06] p-2.5 text-[12px] text-red-700">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          {notice || t('Robot list: {error}', { error: robotsError })}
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
        missingHint={t('Until then, pick a robot on the left to see its Error History.')}
      />
    </>
  )
}

const short = (ms: number): string => msToWall(ms).slice(5, 16)
const hhmmss = (ms: number): string => msToWall(ms).slice(11, 19)

type View = 'timeline' | 'events' | 'list'

const VIEWS: { value: View; label: string; icon: React.ReactNode }[] = [
  { value: 'timeline', label: tl('Timeline'), icon: <GanttChart size={13} /> },
  { value: 'events', label: tl('Events'), icon: <Activity size={13} /> },
  { value: 'list', label: tl('List'), icon: <List size={13} /> }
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
      <header className="app-drag flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-black/[0.08] bg-white/90 px-4 py-2.5 backdrop-blur-xl">
        <div className="min-w-0">
          <div className="font-mono text-[14px] font-semibold text-gray-900">
            {robot.code || robot.vin}
          </div>
          <div className="selectable flex gap-2 font-mono text-[11px] text-gray-500">
            <span>VIN {robot.vin}</span>
            {robot.ip && <span>{robot.ip}</span>}
            {robot.type && <span>{robot.type}</span>}
          </div>
        </div>
        <div className="flex-1" />
        <Button
          size="sm"
          icon={<Download size={13} />}
          title={t(
            "The robot's own logs around a time you pick (default: {default}), as Robot Logs → Download; optionally analyzed as soon as they arrive",
            { default: focus ? t('the {label} time', { label: t(focus.label) }) : t('now') }
          )}
          onClick={() => setLogs({ at: focus?.at ?? msToWall(wallMsOf(new Date())) })}
        >
          {t('Download logs')}
        </Button>
        <SegmentedControl
          value={view}
          onChange={setView}
          options={VIEWS.map((v) => ({ ...v, label: t(v.label) }))}
          ariaLabel={t('Error history view')}
        />
        <Button
          size="sm"
          disabled={view !== 'events' && busy}
          icon={<RefreshCw size={13} className={view !== 'events' && busy ? 'animate-spin' : ''} />}
          onClick={() => {
            fresh.current = true
            catchUp()
            setReload((x) => x + 1)
          }}
        >
          {t('Refresh')}
        </Button>
      </header>

      {/* one filter row: the time window (all views) and the error search (timeline and list) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.07] bg-canvas/60 px-4 py-2">
        <WindowControls span={span} end={end} now={now} onSpan={setSpan} onEnd={setEnd}>
          {atMs !== null && focus && (
            <Button
              size="sm"
              variant="ghost"
              title={t('Put the {label} time back in the window', { label: t(focus.label) })}
              onClick={() => setEnd(atMs + span / 3)}
            >
              {t(focus.button)}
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
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-2 text-gray-400"
            />
            <input
              className={cx(searchInputCls, 'h-7 py-0.5 text-[12px]')}
              placeholder={t('Search errors (Enter)')}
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
            missingHint={t("Until then, Timeline and List show this robot's Error History.")}
          />
        ) : (
          <p className="p-4 text-[13px] text-gray-500">
            {t('VOS lists no IP for this robot, and its event trace is looked up by IP.')}
          </p>
        )
      ) : (
        <>
          {error && (
            <div className="selectable mx-4 mt-3 flex gap-1.5 rounded-[9px] border border-red-500/20 bg-red-500/[0.06] p-2.5 text-[12px] text-red-700">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-1 pt-2.5 text-[11.5px] text-gray-500">
            <span className="flex items-center gap-1.5 tabular-nums">
              {busy && <Loader2 size={11} className="animate-spin text-brand-500" />}
              {data
                ? tp(
                    data.faults.length,
                    '{n} error from {from} to {to}',
                    '{n} errors from {from} to {to}',
                    { from: short(from), to: short(end) }
                  )
                : t('Loading from {from} to {to}', { from: short(from), to: short(end) })}
              {keyword && <> {t('matching "{keyword}"', { keyword })}</>}
            </span>
            {view === 'timeline' && (
              <TimelineLegend marker={markerShown && focus ? t(focus.label) : undefined} />
            )}
          </div>
          {data?.truncated && (
            <p className="px-4 pb-1 text-[11.5px] text-amber-700">
              {t(
                'VOS has more newer errors than the app pages through, so the start of this window may be missing. Search to narrow it down.'
              )}
            </p>
          )}

          <div
            className={cx(
              'min-h-0 flex-1 overflow-y-auto transition-opacity',
              busy && data && !quiet && 'opacity-60'
            )}
          >
            {!data && busy && (
              <p className="flex items-center gap-1.5 p-4 text-[12px] text-gray-500">
                <Loader2 size={12} className="animate-spin text-brand-500" />{' '}
                {t('Loading Error History from VOS…')}
              </p>
            )}
            {data && data.faults.length === 0 && (
              <p className="p-4 text-[13px] text-gray-500">
                {keyword
                  ? t('No errors match "{keyword}" in this window.', { keyword })
                  : t('VOS recorded no errors for this robot in this window.')}{' '}
                {t('Try a longer window or move it earlier.')}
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
                    ? { at: atMs, label: `${t(focus.label)} ${hhmmss(atMs)}` }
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
  const state = faultStateLabel(f.state, t)
  return (
    <footer className="flex items-start gap-3 border-t border-black/[0.08] bg-canvas/95 px-4 py-2.5 text-[12px] backdrop-blur-md">
      <span
        className="mt-1 h-2.5 w-4 shrink-0 rounded-[4px]"
        style={{ background: active ? COLOR_ACTIVE : COLOR_CLEARED }}
      />
      <div className="selectable min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5">
          <span className="font-mono font-semibold text-gray-900">{f.code || t('(no code)')}</span>
          <span className="font-mono text-gray-700 tabular-nums">
            {f.startTime?.slice(0, 19) ?? '?'} → {f.endTime?.slice(11, 19) ?? t('still active')}
          </span>
          {f.duration && <span className="text-gray-500 tabular-nums">{f.duration}</span>}
          {f.level && (
            <span className="rounded-full bg-black/[0.06] px-1.5 py-[1px] text-[10px] font-medium text-gray-700">
              {/^\d+$/.test(f.level) ? `L${f.level}` : f.level}
            </span>
          )}
          {state && (
            <span
              className={cx(
                'flex items-center gap-1 font-medium',
                active ? 'text-red-600' : 'text-gray-500'
              )}
            >
              {active && <AlertTriangle size={11} />}
              {state}
            </span>
          )}
          {f.x && f.y && (
            <span className="text-gray-400">
              {t('at {position}', { position: `${f.x}, ${f.y}` })}
            </span>
          )}
        </div>
        {f.desc && <div className="mt-0.5 text-gray-600">{f.desc}</div>}
      </div>
      <ErrorLogButton robot={robot} fault={f} locationId={locationId} />
      {f.startTime && (
        <button
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-[6px] px-2 py-1 text-[11.5px] font-medium text-brand-600 transition-colors hover:bg-brand-500/[0.09]"
          title={t(
            "The robot's own logs around this error's start (as Robot Logs → Download), and analyze them"
          )}
          onClick={() => onLogs(f)}
        >
          <Download size={12} />
          {t('Robot logs')}
        </button>
      )}
      <button
        className="flex h-6 w-6 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-black/[0.06] hover:text-gray-800"
        aria-label={t('Close')}
        onClick={onClose}
      >
        <X size={13} />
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
    <table className="w-full border-collapse text-[12px]">
      <thead className="sticky top-0 z-10 border-b border-black/[0.08] bg-[#fafafa]/95 text-left text-[11px] font-semibold text-gray-500 backdrop-blur-md">
        <tr>
          <th className="px-4 py-2 font-semibold">{t('Start')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('End')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('Code')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('Description')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('Level')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('State')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('Duration')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('Position')}</th>
          <th className="px-2.5 py-2 font-semibold">{t('Error log')}</th>
        </tr>
      </thead>
      <tbody className="selectable">
        {faults.map((f, i) => (
          <tr
            key={`${f.logId ?? ''}|${f.code}|${f.startTime}|${i}`}
            className="border-b border-black/[0.045] align-top transition-colors even:bg-black/[0.015] hover:bg-black/[0.04]"
          >
            <td className="whitespace-nowrap px-4 py-2 font-mono text-gray-700 tabular-nums">
              {f.startTime?.slice(0, 19) ?? '—'}
            </td>
            <td className="whitespace-nowrap px-2.5 py-2 font-mono text-gray-500 tabular-nums">
              {f.endTime?.slice(0, 19) ?? ''}
            </td>
            <td className="whitespace-nowrap px-2.5 py-2 font-mono font-medium text-gray-900">
              {f.code || '—'}
            </td>
            <td className="px-2.5 py-2 text-gray-700">{f.desc}</td>
            <td className="px-2.5 py-2 text-gray-600">
              {f.level && (/^\d+$/.test(f.level) ? `L${f.level}` : f.level)}
            </td>
            <td
              className={cx(
                'px-2.5 py-2 font-medium',
                f.state === 1 ? 'text-red-600' : 'text-gray-500'
              )}
            >
              {faultStateLabel(f.state, t)}
            </td>
            <td className="whitespace-nowrap px-2.5 py-2 text-gray-600 tabular-nums">
              {f.duration}
            </td>
            <td className="whitespace-nowrap px-2.5 py-2 font-mono text-gray-500 tabular-nums">
              {f.x && f.y ? `${f.x}, ${f.y}` : ''}
            </td>
            <td className="px-2.5 py-1.5">
              <ErrorLogButton robot={robot} fault={f} locationId={locationId} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
