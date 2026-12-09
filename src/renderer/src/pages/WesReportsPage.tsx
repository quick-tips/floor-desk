import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Copy,
  Database,
  FileDown,
  Loader2,
  MapPin,
  Play
} from 'lucide-react'
import {
  ALL_LOCATIONS,
  type Location,
  type WesDailyRow,
  type WesReportKind,
  type WesReportResult,
  type WesStationRow
} from '../../../shared/types'
import { isTimeZone } from '../../../shared/timezone'
import { Button, Empty, SegmentedControl } from '../components/ui'
import { cx, inputBase } from '../lib/cls'
import { formatDuration, timeAgo } from '../lib/format'
import { api, useSettings } from '../lib/hooks'
import { useNav } from '../lib/nav'

const errText = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

// ---------------------------------------------------------------- days

interface Range {
  from: string
  to: string
}

/** Today (YYYY-MM-DD) at the site: in its time zone, else in this computer's. */
function todayAt(loc?: Location): string {
  const timeZone = loc && isTimeZone(loc.timeZone) ? loc.timeZone.trim() : undefined
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date())
  const part = (t: string): string => parts.find((p) => p.type === t)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function addDays(d: string, n: number): string {
  const t = new Date(`${d}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

const monthStart = (d: string): string => `${d.slice(0, 8)}01`

const PRESETS: { label: string; title?: string; range: (today: string) => Range }[] = [
  { label: 'Today', range: (t) => ({ from: t, to: t }) },
  { label: 'Yesterday', range: (t) => ({ from: addDays(t, -1), to: addDays(t, -1) }) },
  {
    label: 'Last 7 days',
    title: 'The 7 days before today, and today so far (the daily totals script’s own days)',
    range: (t) => ({ from: addDays(t, -7), to: t })
  },
  { label: 'This month', range: (t) => ({ from: monthStart(t), to: t }) },
  {
    label: 'Last month',
    range: (t) => {
      const end = addDays(monthStart(t), -1)
      return { from: monthStart(end), to: end }
    }
  }
]
const DEFAULT_PRESET = PRESETS[2]

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const weekday = (d: string): string => WEEKDAYS[new Date(`${d}T00:00:00Z`).getUTCDay()] ?? ''

const sameRange = (a: Range, b: Range): boolean => a.from === b.from && a.to === b.to

// ---------------------------------------------------------------- numbers

const fmt = (n: number | null | undefined, digits = 0): string =>
  n === null || n === undefined
    ? '—'
    : n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })

// ---------------------------------------------------------------- copy and export

type Cell = string | number | null

/** A table to copy or export: its header and its rows, numbers as the database gave them. */
interface Grid {
  head: string[]
  rows: Cell[][]
}

/** Tab-separated, for the clipboard (pastes into a spreadsheet). */
const toTsv = (g: Grid): string =>
  [g.head, ...g.rows].map((r) => r.map((v) => (v === null ? '' : String(v))).join('\t')).join('\n')

/**
 * A CSV field. A spreadsheet takes text that starts with = + - or @ for a formula, so such text
 * from the database gets a ' in front.
 */
function csvField(v: Cell): string {
  if (v === null) return ''
  const s = typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const toCsv = (g: Grid): string =>
  [g.head, ...g.rows].map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n'

const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p

const sum = (xs: (number | null)[]): number => xs.reduce<number>((a, x) => a + (x ?? 0), 0)

// ---------------------------------------------------------------- remembered choices

const TAB_STORE = 'wesReports.tab'

function loadTab(): WesReportKind {
  try {
    return localStorage.getItem(TAB_STORE) === 'stations' ? 'stations' : 'daily'
  } catch {
    return 'daily'
  }
}

function saveTab(t: WesReportKind): void {
  try {
    localStorage.setItem(TAB_STORE, t)
  } catch {
    // the tab just isn't remembered
  }
}

/** The database's last answer for a report and days; `run` is the Run it answered. */
interface Answer {
  run: number
  result?: WesReportResult
  error?: string
}

/** WES reports: picking per day and per station from the location's WES MySQL database. */
export default function WesReportsPage(): React.JSX.Element {
  const settings = useSettings()
  const { go } = useNav()
  const withDb = useMemo(
    () => (settings?.locations ?? []).filter((l) => l.wesDbServer.trim()),
    [settings]
  )
  const active =
    settings && settings.activeLocationId !== ALL_LOCATIONS
      ? settings.locations.find((l) => l.id === settings.activeLocationId)
      : undefined
  const [picked, setPicked] = useState('')
  const loc: Location | undefined = active ?? withDb.find((l) => l.id === picked) ?? withDb[0]
  const locId = loc?.id ?? ''
  const configured = !!loc?.wesDbServer.trim()

  const [tab, setTab] = useState<WesReportKind>(loadTab)
  const [draft, setDraft] = useState<Range>(() => DEFAULT_PRESET.range(todayAt(loc)))
  /** The days the shown report is for (the date fields wait for Run). */
  const [applied, setApplied] = useState<Range>(draft)
  /** Runs asked for, per report and days: one more than answered asks the database again. */
  const [runs, setRuns] = useState<Record<string, number>>({})
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [copied, setCopied] = useState(false)

  const keyOf = (kind: WesReportKind, r: Range): string => `${locId}|${kind}|${r.from}|${r.to}`
  const key = keyOf(tab, applied)
  const want = runs[key] ?? 0
  const answer = answers[key]
  const loading = configured && (!answer || answer.run < want)

  // A report not asked for these days yet (or Run again): ask the database.
  useEffect(() => {
    if (!configured || (answer && answer.run >= want)) return
    void api.wesReport({ locationId: locId, kind: tab, from: applied.from, to: applied.to }).then(
      (result) => setAnswers((a) => ({ ...a, [key]: { run: want, result } })),
      (e) =>
        setAnswers((a) => ({
          ...a,
          [key]: { run: want, result: a[key]?.result, error: errText(e) }
        }))
    )
  }, [configured, locId, tab, applied.from, applied.to, key, want, answer])

  const run = (r: Range): void => {
    setDraft(r)
    setApplied(r)
    const k = keyOf(tab, r)
    setRuns((x) => ({ ...x, [k]: (x[k] ?? 0) + 1 }))
  }

  const draftError =
    !draft.from || !draft.to
      ? 'Pick the first and last day'
      : draft.from > draft.to
        ? 'The first day is after the last day'
        : ''

  const result = answer?.result
  /** The days in the date fields are the ones being asked for now. */
  const runningThese = loading && sameRange(draft, applied)
  const copy = (g: Grid): void => {
    void navigator.clipboard.writeText(toTsv(g)).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }

  /** The last export: where it was saved, or why not. */
  const [saved, setSaved] = useState<{ path?: string; error?: string } | null>(null)
  const exportCsv = async (g: Grid, part?: string): Promise<void> => {
    if (!result || !loc) return
    const days = result.from === result.to ? result.from : `${result.from} to ${result.to}`
    const report = result.kind === 'daily' ? 'WES daily totals' : 'WES stations'
    const name = [report, loc.name, part, days].filter(Boolean).join(' - ')
    setSaved(null)
    try {
      const path = await api.wesExport(`${name}.csv`, toCsv(g))
      if (path) setSaved({ path })
    } catch (e) {
      setSaved({ error: errText(e) })
    }
  }

  if (!settings) return <div className="p-6 text-[13px] text-gray-500">Loading…</div>

  return (
    <div className="flex h-full flex-col bg-white">
      <header className="app-drag flex min-h-[52px] flex-wrap items-center gap-2 border-b border-black/[0.08] bg-white/90 px-4 py-2 backdrop-blur-xl">
        <h1 className="mr-1.5 text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
          WES reports
        </h1>
        {!active && withDb.length > 1 && loc && (
          <label className="flex items-center gap-1.5 text-[12px] text-gray-500">
            <MapPin size={13} className="shrink-0 text-gray-400" />
            <select
              className={cx(inputBase, 'h-7 max-w-44 py-0.5 text-[12px]')}
              value={loc.id}
              onChange={(e) => setPicked(e.target.value)}
            >
              {withDb.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {configured && (
          <SegmentedControl<WesReportKind>
            ariaLabel="Report"
            options={[
              {
                value: 'daily',
                label: 'Daily totals',
                title: 'Orders done and pieces picked a day'
              },
              {
                value: 'stations',
                label: 'Stations',
                title: 'Orders, lines, pieces, entries and logged-in hours per station a day'
              }
            ]}
            value={tab}
            onChange={(t) => {
              setTab(t)
              saveTab(t)
            }}
          />
        )}
      </header>

      {!loc || !configured ? (
        <Empty icon={<Database size={30} strokeWidth={1.6} />} title="No WES database">
          {loc ? `${loc.name} has no WES database set up.` : 'No location has a WES database.'}{' '}
          These reports read picking orders, station entries and operator logins from the WES MySQL
          database.
          <div className="mt-3">
            <Button size="sm" onClick={() => go({ page: 'locations', locationId: loc?.id })}>
              Set up the database in Locations
            </Button>
          </div>
        </Empty>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-2.5 border-b border-black/[0.07] bg-canvas px-4 py-3 text-[12.5px]">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (!draftError) run(draft)
              }}
            >
              <label className="flex items-center gap-1.5 text-gray-600">
                From
                <input
                  type="date"
                  className={cx(inputBase, 'h-7 py-0.5 text-[12px]')}
                  value={draft.from}
                  max={draft.to || undefined}
                  onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                />
              </label>
              <label className="flex items-center gap-1.5 text-gray-600">
                to
                <input
                  type="date"
                  className={cx(inputBase, 'h-7 py-0.5 text-[12px]')}
                  value={draft.to}
                  min={draft.from || undefined}
                  onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                />
              </label>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={!!draftError || runningThese}
                icon={
                  runningThese ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />
                }
                title={draftError || 'Ask the database for these days (both included)'}
              >
                {runningThese ? 'Running…' : 'Run'}
              </Button>
              <div className="ml-1 flex flex-wrap items-center gap-0.5">
                {PRESETS.map((p) => {
                  const r = p.range(todayAt(loc))
                  return (
                    <button
                      key={p.label}
                      type="button"
                      title={p.title ?? `${r.from} to ${r.to}`}
                      disabled={loading && sameRange(r, applied)}
                      onClick={() => run(r)}
                      className={cx(
                        'rounded-[6px] px-2 py-1 text-[12px] font-medium transition-colors disabled:opacity-45',
                        sameRange(r, applied)
                          ? 'bg-brand-500/[0.12] text-brand-700'
                          : 'text-gray-600 hover:bg-black/[0.05] hover:text-gray-900'
                      )}
                    >
                      {p.label}
                    </button>
                  )
                })}
              </div>
            </form>
            <p className="max-w-4xl leading-snug text-gray-600">
              From <b className="font-semibold">{loc.name}</b>&apos;s WES database (
              <span className="font-mono text-[11.5px]">{loc.wesDbServer.trim()}</span>), read only.
              Both days are included; days are cut by the database&apos;s clock.
              {!sameRange(draft, applied) && !draftError && (
                <span className="text-brand-700"> Click Run for the days picked.</span>
              )}
              {draftError && <span className="text-red-600"> {draftError}.</span>}
            </p>
            {answer?.error && !loading && (
              <p className="font-medium text-red-600">{answer.error}</p>
            )}
            {result && (
              <p className="text-[11.5px] text-gray-500">
                {result.from === result.to ? result.from : `${result.from} to ${result.to}`} · asked{' '}
                {timeAgo(result.ranAt)}, answered in {formatDuration(result.ms)}
              </p>
            )}
            {saved?.path && (
              <p className="text-[11.5px] text-emerald-700">
                Exported {fileName(saved.path)} ·{' '}
                <button
                  type="button"
                  className="font-medium text-brand-600 hover:underline"
                  onClick={() => void api.showItem(saved.path!)}
                >
                  Show in folder
                </button>
              </p>
            )}
            {saved?.error && (
              <p className="font-medium text-red-600">Not exported: {saved.error}</p>
            )}
          </div>

          <div
            className={cx(
              'min-h-0 flex-1 overflow-y-auto transition-opacity',
              loading && result && 'opacity-50'
            )}
          >
            {!result ? (
              loading ? (
                <Empty
                  icon={<Loader2 size={30} strokeWidth={1.6} className="animate-spin" />}
                  title="Asking the database…"
                >
                  A month of station data can take the database a while.
                </Empty>
              ) : null
            ) : result.rows.length === 0 ? (
              <Empty icon={<Database size={30} strokeWidth={1.6} />} title="Nothing on these days">
                The database has no finished picking from {result.from} to {result.to}.
              </Empty>
            ) : result.kind === 'daily' ? (
              <DailyTable
                rows={result.rows}
                onCopy={copy}
                onExport={(g) => void exportCsv(g)}
                copied={copied}
              />
            ) : (
              <StationTable
                rows={result.rows}
                onCopy={copy}
                onExport={(g, station) => void exportCsv(g, station)}
                copied={copied}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- daily totals

const dailyGrid = (rows: WesDailyRow[]): Grid => ({
  head: ['Day', 'Orders done', 'Pieces picked'],
  rows: rows.map((r) => [r.date, r.orders, r.qty])
})

const th = 'px-2.5 py-2 font-semibold'
const td = 'px-2.5 py-1.5 text-right tabular-nums'

function DailyTable({
  rows,
  onCopy,
  onExport,
  copied
}: {
  rows: WesDailyRow[]
  onCopy: (g: Grid) => void
  onExport: (g: Grid) => void
  copied: boolean
}): React.JSX.Element {
  const orders = sum(rows.map((r) => r.orders))
  const qty = sum(rows.map((r) => r.qty))
  const n = rows.length
  return (
    <>
      <Toolbar
        onCopy={() => onCopy(dailyGrid(rows))}
        onExport={() => onExport(dailyGrid(rows))}
        copied={copied}
        what="the days"
      >
        <span className="text-[11.5px] text-gray-500">
          {n} day{n === 1 ? '' : 's'} with orders done
        </span>
      </Toolbar>
      <table className="w-full max-w-3xl border-collapse text-[13px]">
        <thead className="sticky top-0 z-10 border-b border-black/[0.08] bg-[#fafafa]/95 text-left text-[11px] font-semibold text-gray-500 backdrop-blur-md">
          <tr>
            <th className={cx(th, 'px-4')} title="stat_date: the day, by the database's clock">
              Day
            </th>
            <th
              className={cx(th, 'text-right')}
              title="order_cnt: picking orders with their done_date on the day"
            >
              Orders done
            </th>
            <th
              className={cx(th, 'pr-4 text-right')}
              title="total_quantity: quantity of the picks (picking_order_fulfill_detail) made on the day"
            >
              Pieces picked
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.date} className="border-b border-black/[0.05] hover:bg-black/[0.02]">
              <td className="px-4 py-1.5 tabular-nums text-gray-900">
                {r.date} <span className="ml-1 text-[11.5px] text-gray-400">{weekday(r.date)}</span>
              </td>
              <td className={td}>{fmt(r.orders)}</td>
              <td className={cx(td, 'pr-4')}>{fmt(r.qty)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="text-gray-900">
          <tr className="border-b border-black/[0.05] bg-canvas font-semibold">
            <td className="px-4 py-1.5">Total</td>
            <td className={td}>{fmt(orders)}</td>
            <td className={cx(td, 'pr-4')}>{fmt(qty)}</td>
          </tr>
          {n > 1 && (
            <tr className="bg-canvas text-gray-600">
              <td className="px-4 py-1.5" title="Over the days the database lists">
                Average a day ({n} days)
              </td>
              <td className={td}>{fmt(orders / n)}</td>
              <td className={cx(td, 'pr-4')}>{fmt(qty / n)}</td>
            </tr>
          )}
        </tfoot>
      </table>
    </>
  )
}

/** The row above a table: its filters and counts, Copy and Export. */
function Toolbar({
  children,
  onCopy,
  onExport,
  copied,
  what
}: {
  children: React.ReactNode
  onCopy: () => void
  onExport: () => void
  copied: boolean
  /** What Copy and Export take, e.g. "the rows shown, in this order". */
  what: string
}): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 border-b border-black/[0.07] px-4 py-2 text-[12px] text-gray-600">
      {children}
      <div className="flex-1" />
      <Button
        size="sm"
        icon={copied ? <Check size={13} /> : <Copy size={13} />}
        onClick={onCopy}
        title={`Copy ${what} (tab-separated, pastes into a spreadsheet)`}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
      <Button
        size="sm"
        icon={<FileDown size={13} />}
        onClick={onExport}
        title={`Save ${what} as a CSV file (opens in Excel)`}
      >
        Export CSV
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------- stations

type StationKey = keyof WesStationRow

interface Col {
  key: StationKey
  label: string
  /** What it is, and the script's column it comes from. */
  title: string
  digits?: number
  text?: boolean
}

const STATION_COLS: Col[] = [
  { key: 'date', label: 'Day', text: true, title: "sum_date: the day, by the database's clock" },
  { key: 'station', label: 'Station', text: true, title: 'station_code' },
  {
    key: 'orders',
    label: 'Orders',
    title:
      'compelted_orders: DONE picking orders with a pick at the station that day (each counted once)'
  },
  {
    key: 'lines',
    label: 'Lines',
    digits: 1,
    title: 'completed_lines: order lines picked; a line picked in part counts as the part picked'
  },
  { key: 'qty', label: 'Pieces', title: 'completed_qty: pieces picked' },
  {
    key: 'entries',
    label: 'Entries',
    title: 'entry_times: robot entries at the station (PICKING_ONLINE_G2P)'
  },
  {
    key: 'm5bEntries',
    label: 'M5B entries',
    title: 'M5B_entry_times: as the script stands, COUNT(1) of every entry, so the same as Entries'
  },
  {
    key: 'm5AvgSec',
    label: 'M5 avg (s)',
    digits: 1,
    title:
      "m5_平均实操时间: average seconds from an M5 robot's entry to its w2p picking job's last update"
  },
  {
    key: 'onlineHours',
    label: 'Online (h)',
    digits: 2,
    title: 'total_online_hour: hours operators were logged in at the station (finished logins only)'
  },
  { key: 'lineHitRate', label: 'Line hit rate', digits: 2, title: '行命中率: lines ÷ entries' },
  { key: 'pieceHitRate', label: 'Piece hit rate', digits: 2, title: '件命中率: pieces ÷ entries' }
]

interface Sort {
  key: StationKey
  desc: boolean
}

const byStation = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true })

/** Sorted by a column (no value last, either way), then by day (newest first) and station. */
function sortStations(rows: WesStationRow[], s: Sort): WesStationRow[] {
  const dir = s.desc ? -1 : 1
  return [...rows].sort((a, b) => {
    const x = a[s.key]
    const y = b[s.key]
    const c =
      x === null || y === null
        ? x === y
          ? 0
          : x === null
            ? 1
            : -1
        : typeof x === 'number' && typeof y === 'number'
          ? (x - y) * dir
          : byStation(String(x), String(y)) * dir
    return c || b.date.localeCompare(a.date) || byStation(a.station, b.station)
  })
}

function StationTable({
  rows,
  onCopy,
  onExport,
  copied
}: {
  rows: WesStationRow[]
  onCopy: (g: Grid) => void
  /** `station`: the one station shown, for the file name. */
  onExport: (g: Grid, station?: string) => void
  copied: boolean
}): React.JSX.Element {
  const [sort, setSort] = useState<Sort>({ key: 'date', desc: true })
  const [picked, setStation] = useState('')
  const stations = useMemo(() => [...new Set(rows.map((r) => r.station))].sort(byStation), [rows])
  // a station the new days don't have shows them all
  const station = stations.includes(picked) ? picked : ''
  const shown = useMemo(
    () => sortStations(station ? rows.filter((r) => r.station === station) : rows, sort),
    [rows, station, sort]
  )

  const total = useMemo(() => {
    // the hit rates over the rows that have entries, as each row's own
    const withEntries = shown.filter((r) => r.entries)
    const entries = sum(withEntries.map((r) => r.entries))
    return {
      orders: sum(shown.map((r) => r.orders)),
      lines: sum(shown.map((r) => r.lines)),
      qty: sum(shown.map((r) => r.qty)),
      entries: sum(shown.map((r) => r.entries)),
      m5bEntries: sum(shown.map((r) => r.m5bEntries)),
      onlineHours: sum(shown.map((r) => r.onlineHours)),
      lineHitRate: entries ? sum(withEntries.map((r) => r.lines)) / entries : null,
      pieceHitRate: entries ? sum(withEntries.map((r) => r.qty)) / entries : null
    }
  }, [shown])

  /** A new column starts with its biggest (or newest) first, a text column A to Z. */
  const sortBy = (c: Col): void =>
    setSort((s) =>
      s.key === c.key
        ? { key: c.key, desc: !s.desc }
        : { key: c.key, desc: !c.text || c.key === 'date' }
    )

  const grid = (): Grid => ({
    head: STATION_COLS.map((c) => c.label),
    rows: shown.map((r) => STATION_COLS.map((c) => r[c.key]))
  })

  return (
    <>
      <Toolbar
        onCopy={() => onCopy(grid())}
        onExport={() => onExport(grid(), station || undefined)}
        copied={copied}
        what="the rows shown, in this order"
      >
        <label className="flex items-center gap-1.5">
          Station
          <select
            className={cx(inputBase, 'h-7 max-w-44 py-0.5 text-[12px]')}
            value={station}
            onChange={(e) => setStation(e.target.value)}
          >
            <option value="">All ({stations.length})</option>
            {stations.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <span className="text-[11.5px] text-gray-500">
          {shown.length} row{shown.length === 1 ? '' : 's'}
        </span>
      </Toolbar>
      <table className="w-full border-collapse text-[13px]">
        <thead className="sticky top-0 z-10 border-b border-black/[0.08] bg-[#fafafa]/95 text-[11px] font-semibold text-gray-500 backdrop-blur-md">
          <tr>
            {STATION_COLS.map((c, i) => {
              const active = sort.key === c.key
              const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp
              return (
                <th
                  key={c.key}
                  className={cx(
                    th,
                    'whitespace-nowrap',
                    c.text ? 'text-left' : 'text-right',
                    i === 0 && 'pl-4',
                    i === STATION_COLS.length - 1 && 'pr-4'
                  )}
                  aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                >
                  <button
                    className={cx(
                      'inline-flex items-center gap-1 transition-colors hover:text-gray-900',
                      active && 'text-gray-900'
                    )}
                    title={c.title}
                    onClick={() => sortBy(c)}
                  >
                    {c.label}
                    <Icon size={11} className={active ? 'text-brand-600' : 'opacity-40'} />
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => {
            // a line between days while sorted by day
            const newDay = sort.key === 'date' && i > 0 && shown[i - 1].date !== r.date
            return (
              <tr
                key={`${r.date}|${r.station}`}
                className={cx(
                  'border-b hover:bg-black/[0.02]',
                  newDay ? 'border-t border-t-black/[0.12]' : '',
                  'border-b-black/[0.05]'
                )}
              >
                {STATION_COLS.map((c, j) => {
                  const v = r[c.key]
                  const last = j === STATION_COLS.length - 1
                  if (c.text)
                    return (
                      <td
                        key={c.key}
                        className={cx(
                          'px-2.5 py-1.5 whitespace-nowrap tabular-nums text-gray-900',
                          j === 0 && 'pl-4'
                        )}
                      >
                        {String(v)}
                        {c.key === 'date' && (
                          <span className="ml-1 text-[11.5px] text-gray-400">
                            {weekday(String(v))}
                          </span>
                        )}
                      </td>
                    )
                  return (
                    <td
                      key={c.key}
                      className={cx(td, last && 'pr-4', v === null && 'text-gray-400')}
                    >
                      {fmt(v as number | null, c.digits)}
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="bg-canvas font-semibold text-gray-900">
            <td className="py-1.5 pl-4" colSpan={2}>
              Total
            </td>
            <td
              className={td}
              title="Each station-day counts its orders: an order picked at two stations counts at both"
            >
              {fmt(total.orders)}
            </td>
            <td className={td}>{fmt(total.lines, 1)}</td>
            <td className={td}>{fmt(total.qty)}</td>
            <td className={td}>{fmt(total.entries)}</td>
            <td className={td}>{fmt(total.m5bEntries)}</td>
            <td className={cx(td, 'text-gray-400')} title="An average of averages would mislead">
              —
            </td>
            <td className={td}>{fmt(total.onlineHours, 2)}</td>
            <td className={td} title="Lines ÷ entries, over the rows with entries">
              {fmt(total.lineHitRate, 2)}
            </td>
            <td className={cx(td, 'pr-4')} title="Pieces ÷ entries, over the rows with entries">
              {fmt(total.pieceHitRate, 2)}
            </td>
          </tr>
        </tfoot>
      </table>
    </>
  )
}
