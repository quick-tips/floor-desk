import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  CircleStop,
  Clock3,
  Copy,
  Loader2,
  MapPin,
  Play,
  RotateCw
} from 'lucide-react'
import {
  ALL_LOCATIONS,
  type Location,
  type RobotClockResult,
  type TimeZoneReport
} from '../../../shared/types'
import {
  type ClockCheck,
  hoursText,
  isTimeZone,
  parseUtcOffset,
  reportClocks,
  resultCheck,
  siteClockText,
  zoneOffsetMin
} from '../../../shared/timezone'
import { utcOffsetLabel } from '../../../shared/vos'
import { Button, Empty } from '../components/ui'
import { cx, inputBase } from '../lib/cls'
import { api, useSettings } from '../lib/hooks'
import { timeAgo } from '../lib/format'
import { useNav } from '../lib/nav'

const VOS_STATUS: Record<number, string> = { 0: 'Offline', 1: 'Online', 2: 'Repair' }

/** What a row shows, worked out from the robot's result and the site's local time. */
interface Row {
  r: RobotClockResult
  check: ClockCheck
  /** The time zone set on the robot and the offset its clock showed disagree. */
  settingOff: boolean
  problem: boolean
}

/** What the table is sorted by: the robot (by IP, else robot code), or the result. */
type SortKey = 'robot' | 'result'
/** `desc` flips the key's own order: highest IP first, or matches first. */
interface Sort {
  key: SortKey
  desc: boolean
}

const SORT_STORE = 'timeZones.sort'
const DEFAULT_SORT: Sort = { key: 'robot', desc: false }

/** The sort chosen last time (kept in this computer's browser storage). */
function loadSort(): Sort {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_STORE) ?? 'null')
    if ((s?.key === 'robot' || s?.key === 'result') && typeof s.desc === 'boolean') return s
  } catch {
    // nothing saved, or storage unavailable
  }
  return DEFAULT_SORT
}

function saveSort(s: Sort): void {
  try {
    localStorage.setItem(SORT_STORE, JSON.stringify(s))
  } catch {
    // the sort just isn't remembered
  }
}

/**
 * How much a row needs attention, most first: off the site's time, a setting the clock doesn't
 * show, no answer, still being checked, nothing known, matches.
 */
function severity({ r, check, settingOff }: Row): number {
  if (check.status === 'off') return 0
  if (settingOff) return 1
  if (r.state === 'failed') return 2
  if (r.state === 'waiting' || r.state === 'checking') return 3
  if (check.status === 'unknown') return 4
  return 5
}

/** How far a row's clock is from the site's, in minutes (0 when it isn't known). */
const gap = ({ check }: Row): number =>
  check.status === 'unknown' ? 0 : Math.abs(check.robotMin - check.siteMin)

/** Robots by IP in numeric order (10.0.2.9 before 10.0.2.10), then robot code. */
function compareRobots(a: RobotClockResult, b: RobotClockResult): number {
  const n = (ip?: string): number[] | null => {
    const p = ip?.split('.').map(Number)
    return p?.length === 4 && !p.some(isNaN) ? p : null
  }
  const [x, y] = [n(a.ip), n(b.ip)]
  if (x && y) {
    for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]
  } else if (x || y) return x ? -1 : 1
  return (a.code ?? a.vin ?? '').localeCompare(b.code ?? b.vin ?? '', undefined, { numeric: true })
}

/** By result: most in need of attention first, the biggest gap first; ties by robot. */
function sortRows(rows: Row[], { key, desc }: Sort): Row[] {
  const dir = desc ? -1 : 1
  return [...rows].sort((a, b) => {
    if (key === 'result') {
      const d = severity(a) - severity(b) || gap(b) - gap(a)
      if (d) return d * dir
      return compareRobots(a.r, b.r)
    }
    return compareRobots(a.r, b.r) * dir
  })
}

/** Tools → Robot time zones: every robot's time zone at a location, checked through VOS in one go. */
export default function TimeZonesPage(): React.JSX.Element {
  const settings = useSettings()
  const { go } = useNav()
  const withVos = useMemo(
    () => (settings?.locations ?? []).filter((l) => l.vosServer.trim()),
    [settings]
  )
  const active =
    settings && settings.activeLocationId !== ALL_LOCATIONS
      ? settings.locations.find((l) => l.id === settings.activeLocationId)
      : undefined
  const [picked, setPicked] = useState('')
  const loc: Location | undefined = active ?? withVos.find((l) => l.id === picked) ?? withVos[0]

  const [report, setReport] = useState<TimeZoneReport | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [copied, setCopied] = useState(false)
  const [sort, setSort] = useState(loadSort)

  /** The same column again flips the order; another column starts in its own order. */
  const sortBy = (key: SortKey): void => {
    const next = { key, desc: sort.key === key ? !sort.desc : false }
    setSort(next)
    saveSort(next)
  }

  const locId = loc?.id
  const reload = useCallback(() => {
    if (!locId) return
    void api
      .timeZoneReport(locId)
      .then((r) => {
        setReport(r)
        setLoaded(true)
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
  }, [locId])
  useEffect(() => {
    reload()
    return api.on('timeZones:changed', (id) => {
      if (id === locId) reload()
    })
  }, [reload, locId])

  const start = async (ips?: string[]): Promise<void> => {
    if (!loc) return
    setError('')
    try {
      setReport(await api.checkTimeZones(loc.id, ips))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const zone = loc && isTimeZone(loc.timeZone) ? loc.timeZone.trim() : ''
  const rows = useMemo((): Row[] => {
    if (!report) return []
    const site = reportClocks(report)
    const where = { timeZone: zone }
    return report.robots.map((r) => {
      const check = resultCheck(r, report, where, site)
      const set = parseUtcOffset(r.timeZone)
      const settingOff =
        set !== undefined && r.clockOffsetMin !== undefined && set !== r.clockOffsetMin
      return {
        r,
        check,
        settingOff,
        problem: check.status === 'off' || settingOff || r.state === 'failed'
      }
    })
  }, [report, zone])

  const counts = useMemo(() => {
    const c = { total: rows.length, ok: 0, off: 0, failed: 0, offline: 0, pending: 0 }
    for (const { r, check, settingOff } of rows) {
      if (r.state === 'waiting' || r.state === 'checking') c.pending++
      else if (r.state === 'offline') c.offline++
      else if (r.state === 'failed') c.failed++
      if (check.status === 'ok' && !settingOff) c.ok++
      if (check.status === 'off' || settingOff) c.off++
    }
    return c
  }, [rows])

  const sorted = useMemo(() => sortRows(rows, sort), [rows, sort])
  const shown = onlyProblems ? sorted.filter((x) => x.problem) : sorted
  const running = !!report?.running
  const site = rows.find((x) => x.check.status !== 'unknown')?.check

  const copy = (): void => {
    const head = ['IP', 'Robot code', 'VOS', 'Set on robot', 'Clock shows', 'Result', 'Checked']
    const lines = sorted.map(({ r, check, settingOff }) =>
      [
        r.ip ?? '',
        r.code ?? '',
        r.status === undefined ? '' : (VOS_STATUS[r.status] ?? String(r.status)),
        r.timeZone ?? '',
        r.clockOffsetMin === undefined ? '' : utcOffsetLabel(r.clockOffsetMin),
        resultText(r, check, settingOff),
        r.checkedAt ? new Date(r.checkedAt).toLocaleString() : ''
      ].join('\t')
    )
    void navigator.clipboard.writeText([head.join('\t'), ...lines].join('\n')).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  if (!settings) return <div className="p-6 text-[13px] text-gray-500">Loading…</div>

  return (
    <div className="flex h-full flex-col bg-white">
      <header className="app-drag flex min-h-[52px] flex-wrap items-center gap-2 border-b border-black/[0.08] bg-white/90 px-4 py-2 backdrop-blur-xl">
        <h1 className="mr-1.5 text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
          Robot time zones
        </h1>
        {!active && withVos.length > 1 && loc && (
          <label className="flex items-center gap-1.5 text-[12px] text-gray-500">
            <MapPin size={13} className="shrink-0 text-gray-400" />
            <select
              className={cx(inputBase, 'h-7 max-w-44 py-0.5 text-[12px]')}
              value={loc.id}
              onChange={(e) => setPicked(e.target.value)}
              disabled={running}
            >
              {withVos.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex-1" />
        {rows.length > 0 && (
          <Button
            size="sm"
            icon={copied ? <Check size={13} /> : <Copy size={13} />}
            onClick={copy}
            title="Copy the table (tab-separated, pastes into a spreadsheet)"
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        )}
        {loc?.vosServer.trim() &&
          (running ? (
            <Button
              size="sm"
              icon={<CircleStop size={13} />}
              onClick={() => void api.stopTimeZoneCheck(loc.id)}
              title="Robots not asked yet are left out; the ones being asked finish"
            >
              Stop
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              icon={<Play size={13} />}
              onClick={() => void start()}
            >
              Check all robots
            </Button>
          ))}
      </header>

      {!loc || !loc.vosServer.trim() ? (
        <Empty icon={<Clock3 size={30} strokeWidth={1.6} />} title="VOS is not set up">
          {loc ? `${loc.name} has no VOS server.` : 'No location has a VOS server.'} This tool asks
          every robot VOS lists for its time zone.
          <div className="mt-3">
            <Button size="sm" onClick={() => go({ page: 'locations', locationId: loc?.id })}>
              Set up VOS in Locations
            </Button>
          </div>
        </Empty>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-3 border-b border-black/[0.07] bg-canvas px-4 py-3 text-[12.5px]">
            <p className="max-w-4xl leading-snug text-gray-600">
              Asks every robot VOS lists at <b className="font-semibold">{loc.name}</b> for its
              smallest log package (basic info: uptime, about 130 KB and a few seconds each, four at
              a time). It reads the time zone set on the robot (
              <code className="text-[11.5px]">pts_info.timeZone</code>) and the offset its clock
              shows. Robots VOS lists offline are not asked: their latest dump in the library stands
              in.
            </p>
            <SiteLine loc={loc} zone={zone} check={site} />
            {error && <p className="font-medium text-red-600">{error}</p>}
            {report && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Stat label="robots" n={counts.total} />
                <Stat label="match" n={counts.ok} tone="ok" />
                <Stat label="off the site's time" n={counts.off} tone="warn" />
                <Stat label="no answer" n={counts.failed} tone="bad" />
                <Stat label="offline" n={counts.offline} />
                {running && <Stat label="to go" n={counts.pending} />}
                <span className="ml-1 text-[11.5px] text-gray-500">
                  {running
                    ? 'Checking…'
                    : `Checked ${timeAgo(new Date(report.finishedAt ?? report.startedAt).toISOString())}`}
                </span>
                <div className="flex-1" />
                <label className="flex items-center gap-1.5 text-[12px] text-gray-600">
                  <input
                    type="checkbox"
                    checked={onlyProblems}
                    onChange={(e) => setOnlyProblems(e.target.checked)}
                  />
                  Problems only
                </label>
              </div>
            )}
            {running && counts.total > 0 && (
              <div className="h-1 overflow-hidden rounded-full bg-black/[0.06]">
                <div
                  className="h-full rounded-full bg-brand-500 transition-[width]"
                  style={{ width: `${((counts.total - counts.pending) / counts.total) * 100}%` }}
                />
              </div>
            )}
          </div>

          {!loaded ? null : !report ? (
            <Empty icon={<Clock3 size={30} strokeWidth={1.6} />} title="Not checked yet">
              Click <b>Check all robots</b> to read every robot&apos;s time zone through VOS.
            </Empty>
          ) : (
            <table className="w-full border-collapse text-[13px]">
              <thead className="sticky top-0 z-10 border-b border-black/[0.08] bg-[#fafafa]/95 text-left text-[11px] font-semibold text-gray-500 backdrop-blur-md">
                <tr>
                  <SortHeader
                    label="Robot"
                    k="robot"
                    sort={sort}
                    onSort={sortBy}
                    className="px-4"
                    order={['lowest IP first', 'highest IP first']}
                  />
                  <th className="px-2.5 py-2 font-semibold">VOS</th>
                  <th
                    className="px-2.5 py-2 font-semibold"
                    title="pts_info.timeZone in the robot's params-v9.json"
                  >
                    Set on robot
                  </th>
                  <th
                    className="px-2.5 py-2 font-semibold"
                    title="The UTC offset the robot's clock showed when it was asked"
                  >
                    Clock shows
                  </th>
                  <SortHeader
                    label="Result"
                    k="result"
                    sort={sort}
                    onSort={sortBy}
                    order={['problems first', 'matches first']}
                  />
                  <th className="px-2.5 py-2 font-semibold">Checked</th>
                  <th className="w-10 px-2.5 py-2 pr-4" />
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <RobotRow
                    key={row.r.ip ?? row.r.vin ?? String(row.r.no)}
                    row={row}
                    disabled={running}
                    onRecheck={() => row.r.ip && void start([row.r.ip])}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  )
}

/** A column header that sorts the table: click to sort by it, again to flip the order. */
function SortHeader({
  label,
  k,
  sort,
  onSort,
  order,
  className
}: {
  label: string
  k: SortKey
  sort: Sort
  onSort: (k: SortKey) => void
  /** The column's own order and the flipped one, for the tooltip. */
  order: [string, string]
  className?: string
}): React.JSX.Element {
  const active = sort.key === k
  const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp
  const [first, flipped] = active && sort.desc ? [order[1], order[0]] : order
  return (
    <th
      className={cx('px-2.5 py-2 font-semibold', className)}
      aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
    >
      <button
        className={cx(
          'inline-flex items-center gap-1 transition-colors hover:text-gray-900',
          active && 'text-gray-900'
        )}
        title={
          active
            ? `Sorted by ${label.toLowerCase()}, ${first}. Click for ${flipped}.`
            : `Sort by ${label.toLowerCase()}, ${order[0]}`
        }
        onClick={() => onSort(k)}
      >
        {label}
        <Icon size={11} className={active ? 'text-brand-600' : 'opacity-40'} />
      </button>
    </th>
  )
}

/** What the robots are compared with: the location's time zone, or most robots' offset. */
function SiteLine({
  loc,
  zone,
  check
}: {
  loc: Location
  zone: string
  check?: ClockCheck
}): React.JSX.Element {
  const { go } = useNav()
  const [now] = useState(() => Date.now())
  const nowMin = zone ? zoneOffsetMin(zone, now) : null
  return (
    <p className="text-gray-700">
      {zone ? (
        <>
          Site time zone: <b className="font-semibold">{zone}</b>
          {nowMin !== null && ` (${utcOffsetLabel(nowMin)} now)`}.
        </>
      ) : (
        <>
          No site time zone is set for {loc.name}
          {check && check.status !== 'unknown' && check.source === 'robots'
            ? `: robots are compared with ${siteClockText(check)}.`
            : ': robots are compared with the offset most of them use.'}
        </>
      )}{' '}
      <button
        className="font-medium text-brand-600 hover:underline"
        onClick={() => go({ page: 'locations', locationId: loc.id })}
      >
        {zone ? 'Change' : 'Set it'}
      </button>
    </p>
  )
}

function Stat({
  label,
  n,
  tone
}: {
  label: string
  n: number
  tone?: 'ok' | 'warn' | 'bad'
}): React.JSX.Element {
  return (
    <span
      className={cx(
        'inline-flex items-baseline gap-1 rounded-[6px] px-2 py-0.5 text-[12px] ring-1 ring-inset',
        !tone || n === 0
          ? 'bg-white text-gray-600 ring-black/[0.08]'
          : tone === 'ok'
            ? 'bg-emerald-500/[0.08] text-emerald-800 ring-emerald-600/20'
            : tone === 'warn'
              ? 'bg-amber-500/[0.1] text-amber-800 ring-amber-600/25'
              : 'bg-red-500/[0.07] text-red-700 ring-red-600/20'
      )}
    >
      <b className="font-semibold tabular-nums">{n}</b>
      {label}
    </span>
  )
}

function RobotRow({
  row,
  disabled,
  onRecheck
}: {
  row: Row
  disabled: boolean
  onRecheck: () => void
}): React.JSX.Element {
  const { r, check, settingOff } = row
  const fromDump = r.source === 'dump'
  return (
    <tr className="border-b border-black/[0.045] even:bg-black/[0.015]">
      <td className="px-4 py-2">
        <div className="font-mono text-[12.5px] text-gray-900">{r.ip ?? r.no ?? r.vin}</div>
        {r.code && <div className="font-mono text-[11px] text-gray-400">{r.code}</div>}
      </td>
      <td className="px-2.5 py-2 text-[12px]">
        <span className={r.status === 1 ? 'text-gray-600' : 'text-gray-400'}>
          {r.status === undefined ? '—' : (VOS_STATUS[r.status] ?? r.status)}
        </span>
      </td>
      <td className="px-2.5 py-2 font-mono text-[12px] text-gray-800">
        {r.timeZone ?? <span className="text-gray-300">—</span>}
        {settingOff && (
          <span
            className="ml-1.5 inline-flex items-center gap-0.5 font-sans text-[11px] text-amber-700"
            title="The robot's clock shows another offset than the time zone set on it"
          >
            <AlertTriangle size={11} /> not applied
          </span>
        )}
      </td>
      <td
        className="px-2.5 py-2 text-[12px] text-gray-800 tabular-nums"
        title={r.robotTime ? `The robot's clock read ${r.robotTime}` : undefined}
      >
        {r.clockOffsetMin === undefined ? (
          <span className="text-gray-300">—</span>
        ) : (
          utcOffsetLabel(r.clockOffsetMin)
        )}
      </td>
      <td className="px-2.5 py-2">
        <Result r={r} check={check} settingOff={settingOff} />
      </td>
      <td className="whitespace-nowrap px-2.5 py-2 text-[12px] text-gray-500">
        {r.checkedAt ? (
          <span title={new Date(r.checkedAt).toLocaleString()}>
            {timeAgo(new Date(r.checkedAt).toISOString())}
            {fromDump && <span className="text-gray-400"> · dump</span>}
          </span>
        ) : (
          <span className="text-gray-300">—</span>
        )}
      </td>
      <td className="px-2.5 py-2 pr-4 text-right">
        {r.ip && r.state !== 'waiting' && r.state !== 'checking' && (
          <Button
            size="sm"
            variant="ghost"
            icon={<RotateCw size={13} />}
            disabled={disabled}
            title="Check this robot again"
            onClick={onRecheck}
          />
        )}
      </td>
    </tr>
  )
}

function Result({
  r,
  check,
  settingOff
}: {
  r: RobotClockResult
  check: ClockCheck
  settingOff: boolean
}): React.JSX.Element {
  if (r.state === 'waiting') return <span className="text-[12px] text-gray-400">Waiting</span>
  if (r.state === 'checking')
    return (
      <span className="inline-flex items-center gap-1.5 text-[12px] text-brand-600">
        <Loader2 size={12} className="animate-spin" /> Asking the robot…
      </span>
    )
  const text = resultText(r, check, settingOff)
  const off = check.status === 'off' || settingOff
  const note =
    r.state === 'failed' ? (
      <span className="block text-[11px] leading-snug text-red-600" title={r.error}>
        No answer: {r.error}
      </span>
    ) : r.state === 'offline' || r.state === 'cancelled' || r.state === 'unchecked' ? (
      <span className="block text-[11px] text-gray-400">
        {r.state === 'offline'
          ? 'Not asked (offline in VOS)'
          : r.state === 'cancelled'
            ? 'Not asked (stopped)'
            : 'Not checked yet'}
        {r.source === 'dump' && `: from dump ${r.dumpName}`}
      </span>
    ) : null
  return (
    <div className="min-w-0 max-w-[420px]">
      {check.status === 'unknown' ? (
        (r.source || !note) && (
          <span className="text-[12px] text-gray-400">{r.source ? 'Offset unknown' : '—'}</span>
        )
      ) : off ? (
        <span className="inline-flex items-center gap-1 rounded-[5px] bg-amber-500/[0.12] px-1.5 py-0.5 text-[12px] font-medium text-amber-800">
          <AlertTriangle size={11} />
          {text}
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-[12px] text-emerald-700">
          <CheckCircle2 size={12} />
          {text}
        </span>
      )}
      {note}
    </div>
  )
}

/** The result in words, for the table and the copied text. */
function resultText(r: RobotClockResult, check: ClockCheck, settingOff: boolean): string {
  if (r.state === 'waiting' || r.state === 'checking') return ''
  const parts: string[] = []
  if (check.status === 'ok' && !settingOff) parts.push('Matches the site')
  else if (check.status === 'off') {
    const d = check.robotMin - check.siteMin
    parts.push(`${hoursText(d)} ${d < 0 ? 'behind' : 'ahead of'} the site`)
  }
  if (settingOff && r.timeZone && r.clockOffsetMin !== undefined)
    parts.push(
      `Setting not applied: clock shows ${utcOffsetLabel(r.clockOffsetMin)}, set to ${r.timeZone}`
    )
  if (r.state === 'failed') parts.push('no answer')
  return parts.join('; ')
}
