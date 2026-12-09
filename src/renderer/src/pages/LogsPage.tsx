import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Ban,
  Camera,
  CheckCircle2,
  Download,
  FileArchive,
  FolderInput,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Link2,
  Loader2,
  MapPin,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  XCircle
} from 'lucide-react'
import {
  ALL_LOCATIONS,
  type Dump,
  type DumpIpSource,
  type Location,
  type RobotType
} from '../../../shared/types'
import { Badge, Button, Empty } from '../components/ui'
import VosErrorsPanel from '../components/VosErrorsPanel'
import DumpMediaCard from '../components/DumpMedia'
import { addMedia } from '../lib/mediaAdd'
import { mediaKind } from '../../../shared/media'
import RobotLogsDialog from '../components/RobotLogsDialog'
import { cx, inputBase, inputCls, searchInputCls } from '../lib/cls'
import {
  activeLocationOf,
  api,
  locationById,
  useAnalyses,
  useJobs,
  useLibrary,
  useRobotTypes,
  useSettings
} from '../lib/hooks'
import { formatCollected, timeAgo } from '../lib/format'
import { utcOffsetLabel } from '../../../shared/vos'
import {
  type ClockCheck,
  clockCheck,
  clockCheckText,
  type SiteClocks,
  siteClocks
} from '../../../shared/timezone'
import { suggestType, typeOf, unmatchedModels } from '../lib/robot'
import { useNav } from '../lib/nav'

const SOURCE_ICON = {
  library: <HardDrive size={13} />,
  linked: <Link2 size={13} />
}
const SOURCE_LABEL = {
  library: 'In the app library (copied / extracted)',
  linked: 'Indexed in place'
}
const IP_SOURCE: Record<DumpIpSource, { label: string; title: string }> = {
  name: { label: 'folder name', title: 'The dump folder (or one above it) is named <ip>_<time>' },
  logsFolder: {
    label: 'logs folder',
    title: 'The logs folder inside the dump is named <ip>_<time>'
  },
  ifconfig: {
    label: 'ifconfig.log',
    title: "The address of the interface with the default route (wifi.log's route table)"
  },
  pm2: { label: 'pm2 agent log', title: "The robotNo in nav_client's pm2_agent.log" }
}

/** The date the list is sorted by: when the robot's logs were collected, or added to the library. */
type SortKey = 'collected' | 'added'
interface Sort {
  key: SortKey
  desc: boolean
}

const SORT_KEY = 'logs.sort'
const DEFAULT_SORT: Sort = { key: 'collected', desc: true }

/** The sort chosen last time (kept in this computer's browser storage). */
function loadSort(): Sort {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null')
    if ((s?.key === 'collected' || s?.key === 'added') && typeof s.desc === 'boolean') return s
  } catch {
    // nothing saved, or storage unavailable
  }
  return DEFAULT_SORT
}

function saveSort(s: Sort): void {
  try {
    localStorage.setItem(SORT_KEY, JSON.stringify(s))
  } catch {
    // the sort just isn't remembered
  }
}

/** Dumps by the chosen date; ones without it (no collection time in the name) go last. */
function sortDumps(dumps: Dump[], { key, desc }: Sort): Dump[] {
  const dateOf = (d: Dump): string | undefined => (key === 'collected' ? d.collectedAt : d.addedAt)
  return [...dumps].sort((a, b) => {
    const x = dateOf(a)
    const y = dateOf(b)
    if (!x || !y) return x ? -1 : y ? 1 : b.addedAt.localeCompare(a.addedAt)
    return desc ? y.localeCompare(x) : x.localeCompare(y)
  })
}

export default function LogsPage({ dumpId }: { dumpId?: string }): React.JSX.Element {
  const [lib] = useLibrary()
  const [types] = useRobotTypes()
  const [analyses] = useAnalyses()
  const jobs = useJobs()
  const { go } = useNav()
  const [q, setQ] = useState('')
  const [typeFilter, setTypeFilter] = useState('all')
  const [sort, setSort] = useState(loadSort)
  const [dragging, setDragging] = useState(false)
  // what is dragged is all photos and videos, and a dump is open to add them to
  const [dragMedia, setDragMedia] = useState(false)
  const [fromVos, setFromVos] = useState(false)
  const [importLocId, setImportLocId] = useState('')
  const settings = useSettings()

  const locations = useMemo(() => settings?.locations ?? [], [settings])
  const isAll = settings?.activeLocationId === ALL_LOCATIONS
  const activeLoc = activeLocationOf(settings)
  const targetLoc = activeLoc ?? locationById(settings, importLocId)
  const showLocColumn = isAll && locations.length > 1
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])

  const locDumps = useMemo(
    () => (activeLoc ? lib.dumps.filter((d) => d.locationId === activeLoc.id) : lib.dumps),
    [lib.dumps, activeLoc]
  )

  /** Each dump's robot clock against its site's local time. */
  const clocks = useMemo(() => {
    const sites = sitesOf(lib.dumps)
    return new Map(
      locDumps.map((d) => [d.id, clockCheck(d, locById.get(d.locationId), sites.get(d.locationId))])
    )
  }, [lib.dumps, locDumps, locById])
  const clocksOff = useMemo(
    () => [...clocks.values()].filter((c) => c.status === 'off').length,
    [clocks]
  )

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const shown = locDumps.filter((d) => {
      const tid = d.overrideTypeId ?? d.detectedTypeId
      if (typeFilter === 'none' && tid) return false
      if (typeFilter !== 'all' && typeFilter !== 'none' && tid !== typeFilter) return false
      if (!needle) return true
      const locName = locById.get(d.locationId)?.name
      return [d.name, d.ip, d.robot.robotCode, d.robot.robotTypeName, d.notes, d.path, locName]
        .filter(Boolean)
        .some((s) => s!.toLowerCase().includes(needle))
    })
    return sortDumps(shown, sort)
  }, [locDumps, q, typeFilter, sort, locById])

  /** The same date again flips the order; another date starts newest first. */
  const sortBy = (key: SortKey): void => {
    const next = { key, desc: sort.key === key ? !sort.desc : true }
    setSort(next)
    saveSort(next)
  }

  const selected = locDumps.find((d) => d.id === dumpId)
  const analysisCount = useMemo(() => {
    const m = new Map<string, number>()
    for (const a of analyses) m.set(a.dumpId, (m.get(a.dumpId) ?? 0) + 1)
    return m
  }, [analyses])

  /** Photos and videos go to the open dump; folders and archives are imported. */
  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDragging(false)
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean)
    const media = selected ? paths.filter((p) => mediaKind(p)) : []
    const rest = paths.filter((p) => !media.includes(p))
    if (selected && media.length) void addMedia(selected.id, media)
    if (rest.length) void api.importPaths(rest, targetLoc?.id)
  }

  const visibleJobs = jobs.slice(0, 5)

  return (
    <div
      className="relative flex h-full bg-white"
      onDragOver={(e) => {
        e.preventDefault()
        const items = [...e.dataTransfer.items]
        setDragMedia(
          !!selected &&
            items.length > 0 &&
            items.every((i) => i.kind === 'file' && /^(image|video)\//.test(i.type))
        )
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="app-drag flex min-h-[52px] flex-wrap items-center gap-2 border-b border-black/[0.08] bg-white/90 px-4 py-2 backdrop-blur-xl">
          <h1 className="mr-1.5 text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
            Log dumps
          </h1>
          <div className="relative w-60">
            <Search
              size={13}
              className="pointer-events-none absolute left-2.5 top-2.5 text-gray-400"
            />
            <input
              className={cx(searchInputCls, 'h-8 py-1')}
              placeholder="Search IP, robot code, notes…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select
            className={cx(inputBase, 'h-8 w-44 shrink-0 py-1')}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="all">All robot types</option>
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
            <option value="none">Unassigned</option>
          </select>
          <div className="flex-1" />
          {isAll && locations.length > 1 && targetLoc && (
            <label
              className="flex items-center gap-1.5 text-[12px] text-gray-500"
              title="Location for newly added folders, archives, and VOS downloads"
            >
              <MapPin size={13} className="shrink-0 text-gray-400" />
              <select
                className={cx(inputBase, 'h-7 max-w-40 py-0.5 text-[12px]')}
                value={targetLoc.id}
                onChange={(e) => setImportLocId(e.target.value)}
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    Import to: {l.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {targetLoc?.vosServer.trim() && (
            <Button
              size="sm"
              icon={<Download size={13} />}
              title={`Download a robot's logs around a time from ${targetLoc.name}'s VOS, and optionally analyze them as soon as they arrive`}
              onClick={() => setFromVos(true)}
            >
              From VOS
            </Button>
          )}
          <Button
            size="sm"
            icon={<FolderInput size={13} />}
            onClick={async () => {
              const p = await api.pickFolder(
                targetLoc ? `Add a log dump folder to ${targetLoc.name}` : 'Add a log dump folder'
              )
              if (p) await api.importPaths([p], targetLoc?.id)
            }}
          >
            Add folder
          </Button>
          <Button
            size="sm"
            icon={<Archive size={13} />}
            onClick={async () => {
              const ps = await api.pickArchives()
              if (ps.length) await api.importPaths(ps, targetLoc?.id)
            }}
          >
            Add archives
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<RefreshCw size={13} className={lib.scanning ? 'animate-spin' : ''} />}
            onClick={() => api.rescan()}
            title="Rescan log folders"
          >
            Rescan
          </Button>
        </header>

        {visibleJobs.length > 0 && (
          <div className="space-y-1 border-b border-black/[0.07] bg-canvas px-4 py-2">
            {visibleJobs.map((j) => (
              <div key={j.id} className="flex items-center gap-2 text-[12px]">
                {j.status === 'running' && (
                  <Loader2 size={13} className="animate-spin text-brand-500" />
                )}
                {j.status === 'done' && <CheckCircle2 size={13} className="text-emerald-600" />}
                {j.status === 'error' && <XCircle size={13} className="text-red-500" />}
                {j.status === 'cancelled' && <Ban size={13} className="text-gray-400" />}
                <span className="text-gray-800">{j.label}</span>
                {j.status === 'running' && j.detail && (
                  <span className="truncate text-gray-500 tabular-nums">— {j.detail}</span>
                )}
                {j.status === 'running' && j.progress !== undefined && (
                  <span className="text-gray-500 tabular-nums">
                    {Math.floor(j.progress * 100)}%
                  </span>
                )}
                {j.status === 'cancelled' && <span className="text-gray-500">— cancelled</span>}
                {j.error && <span className="truncate text-red-600">— {j.error}</span>}
                <span className="text-gray-400 tabular-nums">{timeAgo(j.startedAt)}</span>
                {j.status === 'running' && j.cancellable && (
                  <button
                    className="text-[11.5px] font-medium text-brand-600 hover:underline"
                    onClick={() => void api.cancelJob(j.id)}
                  >
                    Cancel
                  </button>
                )}
                {j.status === 'done' && j.outputPath && (
                  <button
                    className="text-[11.5px] font-medium text-brand-600 hover:underline"
                    onClick={() => void api.showItem(j.outputPath!)}
                  >
                    Show in folder
                  </button>
                )}
              </div>
            ))}
            {jobs.some((j) => j.status !== 'running') && (
              <button
                className="text-[11.5px] font-medium text-brand-600 hover:underline"
                onClick={() => api.clearFinishedJobs()}
              >
                Clear finished
              </button>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {locDumps.length === 0 ? (
            <Empty
              icon={<FolderSearch size={30} strokeWidth={1.6} />}
              title={
                lib.scanning
                  ? 'Scanning…'
                  : activeLoc && locations.length > 1
                    ? `No log dumps in ${activeLoc.name} yet`
                    : 'No log dumps yet'
              }
            >
              Drop dump folders or .tar.gz / .7z archives here, use <b>Add folder</b>
              {targetLoc?.vosServer.trim() ? (
                <>
                  , or download a robot&apos;s logs with <b>From VOS</b>
                </>
              ) : null}
              .
              {activeLoc && lib.dumps.length > 0 && (
                <div className="mt-3">
                  <Button size="sm" onClick={() => void api.setActiveLocation(ALL_LOCATIONS)}>
                    Show all {lib.dumps.length} dumps across all locations
                  </Button>
                </div>
              )}
            </Empty>
          ) : (
            <table className="w-full border-collapse text-[13px]">
              <thead className="sticky top-0 z-10 border-b border-black/[0.08] bg-[#fafafa]/95 text-left text-[11px] font-semibold text-gray-500 backdrop-blur-md">
                <tr>
                  <th className="px-4 py-2 font-semibold">Dump</th>
                  {showLocColumn && <th className="px-2.5 py-2 font-semibold">Location</th>}
                  <th className="px-2.5 py-2 font-semibold">Robot type</th>
                  <th className="px-2.5 py-2 font-semibold">Robot</th>
                  <SortHeader
                    label="Collected"
                    what="when the robot's logs were collected"
                    k="collected"
                    sort={sort}
                    onSort={sortBy}
                  />
                  <th
                    className="px-2.5 py-2 font-semibold"
                    title="The UTC offset the robot logs in, checked against its location's time zone (or, without one, the offset most of the location's robots log in)"
                  >
                    Time zone
                  </th>
                  <SortHeader
                    label="Added"
                    what="when the dump was added to the library"
                    k="added"
                    sort={sort}
                    onSort={sortBy}
                  />
                  <th className="px-2.5 py-2 pr-4 text-right font-semibold">Analyses</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const t = typeOf(d, types)
                  const locName = locById.get(d.locationId)?.name
                  const isSelected = d.id === dumpId
                  return (
                    <tr
                      key={d.id}
                      onClick={() => go({ page: 'logs', dumpId: d.id })}
                      className={cx(
                        'cursor-pointer border-b border-black/[0.045] transition-colors',
                        isSelected
                          ? 'bg-brand-500/[0.11]'
                          : 'even:bg-black/[0.015] hover:bg-black/[0.04]'
                      )}
                    >
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={cx(isSelected ? 'text-brand-600' : 'text-gray-400')}
                            title={SOURCE_LABEL[d.source]}
                          >
                            {SOURCE_ICON[d.source]}
                          </span>
                          <span
                            className={cx(
                              'font-mono text-[12.5px]',
                              isSelected ? 'font-medium text-brand-900' : 'text-gray-900'
                            )}
                          >
                            {d.name}
                          </span>
                          {!!d.mediaCount && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[11px] text-gray-400 tabular-nums"
                              title={`${d.mediaCount} photo${d.mediaCount === 1 ? '' : 's'} and video${d.mediaCount === 1 ? '' : 's'} attached`}
                            >
                              <Camera size={11} />
                              {d.mediaCount}
                            </span>
                          )}
                        </div>
                        {d.notes && (
                          <div className="truncate pl-5 text-[11.5px] text-gray-500">{d.notes}</div>
                        )}
                      </td>
                      {showLocColumn && (
                        <td className="px-2.5 py-2">
                          <Badge>{locName ?? d.locationId}</Badge>
                        </td>
                      )}
                      <td className="px-2.5 py-2">
                        {t ? (
                          <Badge color={t.color}>
                            {t.name}
                            {d.overrideTypeId && <span title="Set manually">*</span>}
                          </Badge>
                        ) : (
                          <Badge>Unassigned</Badge>
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-mono text-[12px] text-gray-600">
                        {d.robot.robotCode ?? '—'}
                      </td>
                      <td className="px-2.5 py-2 text-[12.5px] text-gray-700 tabular-nums">
                        {formatCollected(d.collectedAt)}
                      </td>
                      <td className="whitespace-nowrap px-2.5 py-2">
                        <ClockCell check={clocks.get(d.id)} />
                      </td>
                      <td
                        className="whitespace-nowrap px-2.5 py-2 text-[12.5px] text-gray-500 tabular-nums"
                        title={new Date(d.addedAt).toLocaleString()}
                      >
                        {timeAgo(d.addedAt)}
                      </td>
                      <td className="px-2.5 py-2 pr-4 text-right text-[12.5px] font-medium text-gray-600 tabular-nums">
                        {analysisCount.get(d.id) ?? ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        <footer className="border-t border-black/[0.07] bg-canvas/85 px-4 py-1.5 text-[11.5px] text-gray-500 tabular-nums">
          {filtered.length} of {locDumps.length} dumps
          {clocksOff > 0 && (
            <span className="text-amber-700">
              {' · '}
              {clocksOff} off the site&apos;s time zone
            </span>
          )}
          {activeLoc && lib.dumps.length > locDumps.length && (
            <span> ({lib.dumps.length} across all locations)</span>
          )}
          {lib.hiddenCount > 0 && (
            <>
              {' · '}
              {lib.hiddenCount} hidden{' '}
              <button
                className="font-medium text-brand-600 hover:underline"
                onClick={() => api.unhideAll()}
              >
                show again
              </button>
            </>
          )}
          {' · drop folders or archives anywhere on this page to import'}
          {selected && ', photos and videos to add them to the open dump'}
          {targetLoc && locations.length > 1 && ` into ${targetLoc.name}`}
        </footer>
      </section>

      {selected && (
        <DumpDetail key={selected.id} dump={selected} types={types} locations={locations} />
      )}

      {fromVos && targetLoc && (
        <RobotLogsDialog locationId={targetLoc.id} onClose={() => setFromVos(false)} />
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-brand-500/80 bg-white/85 shadow-xl backdrop-blur-md">
          <div className="flex flex-col items-center gap-2.5 text-brand-600">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-500/12">
              <Upload size={24} />
            </div>
            <div className="text-[14px] font-semibold tracking-[-0.01em] text-gray-900">
              {dragMedia && selected ? (
                <>
                  Drop photos and videos to add them to{' '}
                  <span className="font-mono">{selected.name}</span>
                </>
              ) : (
                <>
                  Drop dump folders or archives to import
                  {targetLoc && locations.length > 1 ? ` into ${targetLoc.name}` : ''}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** A date column's header: click to sort by it, again to flip the order. */
function SortHeader({
  label,
  what,
  k,
  sort,
  onSort
}: {
  label: string
  /** "when …", for the tooltip. */
  what: string
  k: SortKey
  sort: Sort
  onSort: (k: SortKey) => void
}): React.JSX.Element {
  const active = sort.key === k
  const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp
  return (
    <th
      className="px-2.5 py-2 font-semibold"
      aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
    >
      <button
        className={cx(
          'inline-flex items-center gap-1 transition-colors hover:text-gray-900',
          active && 'text-gray-900'
        )}
        title={
          active
            ? `Sorted by ${what}, ${sort.desc ? 'newest' : 'oldest'} first. Click for ${sort.desc ? 'oldest' : 'newest'} first.`
            : `Sort by ${what}, newest first`
        }
        onClick={() => onSort(k)}
      >
        {label}
        <Icon size={11} className={active ? 'text-brand-600' : 'opacity-40'} />
      </button>
    </th>
  )
}

/** Each location's robot clocks, from its dumps. */
function sitesOf(dumps: Dump[]): Map<string, SiteClocks> {
  const by = new Map<string, Dump[]>()
  for (const d of dumps) by.set(d.locationId, [...(by.get(d.locationId) ?? []), d])
  return new Map([...by].map(([id, ds]) => [id, siteClocks(ds)]))
}

/** The robot's UTC offset, flagged when it isn't the site's local time. */
function ClockCell({ check }: { check?: ClockCheck }): React.JSX.Element {
  if (!check || check.robotMin === undefined)
    return <span className="text-[12px] text-gray-300">—</span>
  const label = utcOffsetLabel(check.robotMin)
  return check.status === 'off' ? (
    <span
      className="inline-flex items-center gap-1 rounded-[5px] bg-amber-500/[0.12] px-1.5 py-0.5 text-[12px] font-medium text-amber-800 tabular-nums"
      title={`${label}: ${clockCheckText(check)}`}
    >
      <AlertTriangle size={11} />
      {label}
    </span>
  ) : (
    <span
      className="text-[12px] text-gray-500 tabular-nums"
      title={`${label}: ${clockCheckText(check)}`}
    >
      {label}
    </span>
  )
}

function DumpDetail({
  dump,
  types,
  locations
}: {
  dump: Dump
  types: RobotType[]
  locations: Location[]
}): React.JSX.Element {
  const { go, newAnalysis } = useNav()
  const [analyses] = useAnalyses()
  const [notes, setNotes] = useState(dump.notes)
  const detected = types.find((t) => t.id === dump.detectedTypeId)
  const [lib] = useLibrary()
  const model = unmatchedModels([dump], types)[0]
  const location = locations.find((l) => l.id === dump.locationId)
  const clock = useMemo(
    () => clockCheck(dump, location, sitesOf(lib.dumps).get(dump.locationId)),
    [dump, location, lib.dumps]
  )
  const forDump = analyses.filter((a) => a.dumpId === dump.id)
  const r = dump.robot
  const mainVersions = [
    'nav_process',
    'nav_client',
    'lower_computer',
    'camera_server_ipu',
    'fusion_server'
  ].filter((k) => dump.versions[k])

  return (
    <aside className="flex w-[408px] shrink-0 flex-col border-l border-black/[0.08] bg-canvas">
      <div className="border-b border-black/[0.07] bg-white/85 p-4 backdrop-blur-md">
        <div className="selectable font-mono text-[13.5px] font-semibold text-gray-900">
          {dump.name}
        </div>
        <button
          className="mt-1 block w-full truncate text-left text-[11.5px] text-brand-600 hover:underline"
          title={dump.path}
          onClick={() => api.openPath(dump.path)}
        >
          {dump.path}
        </button>
        <div className="mt-3 flex items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={<Play size={13} />}
            onClick={() => newAnalysis(dump.id)}
          >
            New analysis
          </Button>
          <Button size="sm" icon={<FolderOpen size={13} />} onClick={() => api.openPath(dump.path)}>
            Open
          </Button>
          <Button
            size="sm"
            icon={<FileArchive size={13} />}
            title="Save this dump as a .7z, compressed as small as it gets (LZMA2, level 9, solid). The files go in unchanged; progress shows in the jobs list."
            onClick={() => void api.exportDump(dump.id)}
          >
            Export 7z
          </Button>
          <div className="flex-1" />
          <Button
            size="sm"
            variant="ghost"
            className="text-gray-500 hover:text-red-600"
            icon={<Trash2 size={14} />}
            title="Remove from list"
            onClick={async () => {
              const inLibrary = dump.source === 'library'
              const ok = await api.confirm(
                inLibrary
                  ? 'Delete this dump from the app library?'
                  : 'Hide this dump from the list?',
                inLibrary
                  ? 'The extracted/copied files in the library folder will be deleted. The original archive is not touched.'
                  : 'Files on disk are not touched. You can show hidden dumps again from the footer.',
                inLibrary ? 'Delete files' : 'Hide'
              )
              if (ok) {
                await api.removeDump(dump.id, inLibrary)
                go({ page: 'logs' })
              }
            }}
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 text-[13px]">
        <div className="mac-card divide-y divide-black/[0.06]">
          <section className="space-y-1.5 p-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[11.5px] font-semibold text-gray-500">Location</h3>
              <button
                className="text-[11.5px] font-medium text-brand-600 hover:underline"
                onClick={() => go({ page: 'locations', locationId: dump.locationId })}
              >
                Manage
              </button>
            </div>
            <select
              className={inputCls}
              value={dump.locationId}
              disabled={locations.length <= 1}
              onChange={(e) => void api.setDumpLocation(dump.id, e.target.value)}
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </section>

          <section className="space-y-1.5 p-3">
            <h3 className="text-[11.5px] font-semibold text-gray-500">Robot type</h3>
            <select
              className={inputCls}
              value={dump.overrideTypeId ?? ''}
              onChange={(e) => api.setDumpType(dump.id, e.target.value || null)}
            >
              <option value="">Auto-detect → {detected ? detected.name : 'no match'}</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} (manual)
                </option>
              ))}
            </select>
            {!detected && !dump.overrideTypeId && (
              <div className="space-y-2 pt-1">
                <p className="text-[11.5px] leading-snug text-amber-700">
                  No robot type matches
                  {model ? (
                    <>
                      {' '}
                      model <span className="font-mono font-medium">{model.model}</span>
                    </>
                  ) : (
                    ' this dump (it has no params-v9.json)'
                  )}
                  . Pick one above, or create a type for it.
                </p>
                {model && (
                  <Button
                    size="sm"
                    icon={<Plus size={12} />}
                    onClick={() =>
                      go({
                        page: 'robots',
                        typeId: 'new',
                        prefill: suggestType(model, lib.dumps, types)
                      })
                    }
                  >
                    Create robot type for {model.model}
                  </Button>
                )}
              </div>
            )}
          </section>
        </div>

        <VosErrorsPanel dump={dump} />

        <section className="mac-card p-3.5">
          <h3 className="mb-2 text-[11.5px] font-semibold text-gray-500">Details</h3>
          <dl className="selectable grid grid-cols-[104px_1fr] gap-x-3 gap-y-1.5 text-[12.5px]">
            <dt className="text-gray-500">IP</dt>
            <dd className="min-w-0 text-gray-900">
              <span className="font-mono">{dump.ip ?? '—'}</span>
              {dump.ipSource && (
                <span
                  className="ml-1.5 text-[11px] text-gray-400"
                  title={IP_SOURCE[dump.ipSource].title}
                >
                  from {IP_SOURCE[dump.ipSource].label}
                </span>
              )}
            </dd>
            <dt className="text-gray-500">Collected</dt>
            <dd className="text-gray-900 tabular-nums">
              {formatCollected(dump.collectedAt)}
              {dump.collectedAt && (
                <span
                  className="ml-1.5 text-[11px] text-gray-400"
                  title="The robot's own clock, from the logs folder it named when collecting. The UTC offset comes from the dump's log lines."
                >
                  robot clock
                  {dump.utcOffsetMin === undefined
                    ? ', UTC offset not found'
                    : `, ${utcOffsetLabel(dump.utcOffsetMin)}`}
                </span>
              )}
            </dd>
            <dt className="text-gray-500">Time zone</dt>
            <dd className="min-w-0 text-gray-900">
              <ClockCell check={clock} />
              {dump.robot.timeZone && (
                <span
                  className="ml-1.5 text-[11px] text-gray-400"
                  title="The time zone set on the robot: pts_info.timeZone in params-v9.json"
                >
                  set on robot: {dump.robot.timeZone}
                </span>
              )}
              <p
                className={cx(
                  'mt-0.5 text-[11.5px] leading-snug',
                  clock.status === 'off' ? 'text-amber-700' : 'text-gray-500'
                )}
              >
                {clockCheckText(clock)}
                {clock.status === 'unknown' && clock.robotMin !== undefined && (
                  <>
                    {' '}
                    <button
                      className="font-medium text-brand-600 hover:underline"
                      onClick={() => go({ page: 'locations', locationId: dump.locationId })}
                    >
                      Set it
                    </button>
                  </>
                )}
              </p>
            </dd>
            {dump.requestedAt && (
              <>
                <dt className="text-gray-500">Asked for</dt>
                <dd
                  className="text-gray-900 tabular-nums"
                  title="The time in the dump folder's name: the time asked for when the logs were downloaded from VOS, on the clock of the computer that asked."
                >
                  {formatCollected(dump.requestedAt)}
                  <span className="ml-1.5 text-[11px] text-gray-400">folder name</span>
                </dd>
              </>
            )}
            <dt className="text-gray-500">Robot code</dt>
            <dd className="font-mono text-gray-900">{r.robotCode ?? '—'}</dd>
            <dt className="text-gray-500">Type name</dt>
            <dd className="text-gray-900">
              {[r.robotTypeName, r.robotType, r.robotTypeCode].filter(Boolean).join(' · ') || '—'}
            </dd>
            <dt className="text-gray-500">AGV model</dt>
            <dd className="text-gray-900">{r.agvModel ?? '—'}</dd>
            <dt className="text-gray-500">Source</dt>
            <dd className="text-gray-900">{SOURCE_LABEL[dump.source]}</dd>
            {dump.archivePath && (
              <>
                <dt className="text-gray-500">Archive</dt>
                <dd
                  className="truncate font-mono text-[11.5px] text-gray-700"
                  title={dump.archivePath}
                >
                  {dump.archivePath}
                </dd>
              </>
            )}
            {mainVersions.map((k) => (
              <div key={k} className="contents">
                <dt className="truncate text-gray-500">{k}</dt>
                <dd className="truncate font-mono text-[11.5px] text-gray-800">
                  {dump.versions[k]}
                </dd>
              </div>
            ))}
          </dl>
          {Object.keys(dump.versions).length > mainVersions.length && (
            <details className="mt-2.5 border-t border-black/[0.06] pt-2 text-[12px]">
              <summary className="cursor-pointer font-medium text-gray-600 hover:text-gray-900">
                All {Object.keys(dump.versions).length} component versions
              </summary>
              <dl className="selectable mt-1.5 grid grid-cols-[145px_1fr] gap-x-3 gap-y-1">
                {Object.entries(dump.versions).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="truncate text-gray-500">{k}</dt>
                    <dd className="truncate font-mono text-[11.5px] text-gray-800">{v}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </section>

        {dump.modules.length > 0 && (
          <section className="mac-card p-3.5">
            <h3 className="mb-2 text-[11.5px] font-semibold text-gray-500">Log modules</h3>
            <div className="flex flex-wrap gap-1">
              {dump.modules.map((m) => (
                <Badge key={m}>{m}</Badge>
              ))}
            </div>
          </section>
        )}

        <DumpMediaCard dump={dump} />

        <section className="mac-card p-3.5">
          <h3 className="mb-2 text-[11.5px] font-semibold text-gray-500">Notes</h3>
          <textarea
            className={cx(inputCls, 'h-20 resize-y')}
            placeholder="What happened on site, ticket number, fault code…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes !== dump.notes && api.setDumpNotes(dump.id, notes)}
          />
        </section>

        <section className="mac-card p-3.5">
          <h3 className="mb-2 text-[11.5px] font-semibold text-gray-500">
            Analyses ({forDump.length})
          </h3>
          {forDump.length === 0 && <p className="text-[12px] text-gray-400">None yet.</p>}
          <div className="space-y-0.5">
            {forDump.map((a) => (
              <button
                key={a.id}
                onClick={() => go({ page: 'analyses', analysisId: a.id })}
                className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12.5px] transition-colors hover:bg-black/[0.045]"
              >
                <StatusDot status={a.status} />
                <span className="flex-1 truncate text-gray-800">{a.title}</span>
                <span className="text-[11.5px] text-gray-400 tabular-nums">
                  {timeAgo(a.createdAt)}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </aside>
  )
}

export function StatusDot({ status }: { status: string }): React.JSX.Element {
  return (
    <span
      className={cx(
        'inline-block h-2 w-2 shrink-0 rounded-full',
        status === 'running' && 'animate-pulse bg-brand-500',
        status === 'done' && 'bg-emerald-500',
        status === 'error' && 'bg-red-500',
        status === 'stopped' && 'bg-amber-500'
      )}
      title={status}
    />
  )
}
