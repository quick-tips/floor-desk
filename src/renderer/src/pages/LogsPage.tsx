import { useMemo, useState } from 'react'
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Download,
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
import RobotLogsDialog from '../components/RobotLogsDialog'
import { cx, inputBase, inputCls } from '../lib/cls'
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

  const onDrop = (e: React.DragEvent): void => {
    e.preventDefault()
    setDragging(false)
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean)
    if (paths.length) void api.importPaths(paths, targetLoc?.id)
  }

  const visibleJobs = jobs.slice(0, 5)

  return (
    <div
      className="relative flex h-full"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-2 border-b border-gray-200 px-4 py-3">
          <h1 className="mr-2 text-lg font-semibold">Log dumps</h1>
          <div className="relative w-64">
            <Search size={14} className="absolute left-2.5 top-2.5 text-gray-500" />
            <input
              className={cx(inputCls, 'pl-8')}
              placeholder="Search IP, robot code, notes…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select
            className={cx(inputBase, 'w-48 shrink-0')}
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
              className="flex items-center gap-1.5 text-xs text-gray-500"
              title="Location for newly added folders, archives, and VOS downloads"
            >
              <MapPin size={13} className="shrink-0" />
              <select
                className={cx(inputBase, 'max-w-40 py-1 text-xs')}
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
              icon={<Download size={15} />}
              title={`Download a robot's logs around a time from ${targetLoc.name}'s VOS, and optionally analyze them as soon as they arrive`}
              onClick={() => setFromVos(true)}
            >
              From VOS
            </Button>
          )}
          <Button
            icon={<FolderInput size={15} />}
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
            icon={<Archive size={15} />}
            onClick={async () => {
              const ps = await api.pickArchives()
              if (ps.length) await api.importPaths(ps, targetLoc?.id)
            }}
          >
            Add archives
          </Button>
          <Button
            icon={<RefreshCw size={15} className={lib.scanning ? 'animate-spin' : ''} />}
            onClick={() => api.rescan()}
          >
            Rescan
          </Button>
        </header>

        {visibleJobs.length > 0 && (
          <div className="space-y-1 border-b border-gray-200 bg-gray-50 px-4 py-2">
            {visibleJobs.map((j) => (
              <div key={j.id} className="flex items-center gap-2 text-xs">
                {j.status === 'running' && (
                  <Loader2 size={13} className="animate-spin text-amber-600" />
                )}
                {j.status === 'done' && <CheckCircle2 size={13} className="text-green-600" />}
                {j.status === 'error' && <XCircle size={13} className="text-red-500" />}
                <span className="text-gray-700">{j.label}</span>
                {j.error && <span className="truncate text-red-600">— {j.error}</span>}
                <span className="text-gray-500">{timeAgo(j.startedAt)}</span>
              </div>
            ))}
            {jobs.some((j) => j.status !== 'running') && (
              <button
                className="text-xs text-gray-500 hover:text-gray-700"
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
              icon={<FolderSearch size={40} />}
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
                  <Button
                    size="sm"
                    onClick={() => void api.setActiveLocation(ALL_LOCATIONS)}
                  >
                    Show all {lib.dumps.length} dumps across all locations
                  </Button>
                </div>
              )}
            </Empty>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-100 text-left text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Dump</th>
                  {showLocColumn && <th className="px-2 py-2 font-medium">Location</th>}
                  <th className="px-2 py-2 font-medium">Robot type</th>
                  <th className="px-2 py-2 font-medium">Robot</th>
                  <SortHeader
                    label="Collected"
                    what="when the robot's logs were collected"
                    k="collected"
                    sort={sort}
                    onSort={sortBy}
                  />
                  <SortHeader
                    label="Added"
                    what="when the dump was added to the library"
                    k="added"
                    sort={sort}
                    onSort={sortBy}
                  />
                  <th className="px-2 py-2 font-medium text-right">Analyses</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const t = typeOf(d, types)
                  const locName = locById.get(d.locationId)?.name
                  return (
                    <tr
                      key={d.id}
                      onClick={() => go({ page: 'logs', dumpId: d.id })}
                      className={cx(
                        'cursor-pointer border-t border-gray-200',
                        d.id === dumpId ? 'bg-brand-50' : 'hover:bg-gray-100'
                      )}
                    >
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-2">
                          <span className="text-gray-500" title={SOURCE_LABEL[d.source]}>
                            {SOURCE_ICON[d.source]}
                          </span>
                          <span className="font-mono text-[13px] text-gray-800">{d.name}</span>
                        </div>
                        {d.notes && (
                          <div className="truncate pl-5 text-xs text-gray-500">{d.notes}</div>
                        )}
                      </td>
                      {showLocColumn && (
                        <td className="px-2 py-2">
                          <Badge>{locName ?? d.locationId}</Badge>
                        </td>
                      )}
                      <td className="px-2 py-2">
                        {t ? (
                          <Badge color={t.color}>
                            {t.name}
                            {d.overrideTypeId && <span title="Set manually">*</span>}
                          </Badge>
                        ) : (
                          <Badge>Unassigned</Badge>
                        )}
                      </td>
                      <td className="px-2 py-2 font-mono text-xs text-gray-600">
                        {d.robot.robotCode ?? '—'}
                      </td>
                      <td className="px-2 py-2 text-gray-700">{formatCollected(d.collectedAt)}</td>
                      <td
                        className="whitespace-nowrap px-2 py-2 text-gray-600"
                        title={new Date(d.addedAt).toLocaleString()}
                      >
                        {timeAgo(d.addedAt)}
                      </td>
                      <td className="px-2 py-2 pr-4 text-right text-gray-600">
                        {analysisCount.get(d.id) ?? ''}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
        <footer className="border-t border-gray-200 px-4 py-1.5 text-xs text-gray-500">
          {filtered.length} of {locDumps.length} dumps
          {activeLoc && lib.dumps.length > locDumps.length && (
            <span> ({lib.dumps.length} across all locations)</span>
          )}
          {lib.hiddenCount > 0 && (
            <>
              {' · '}
              {lib.hiddenCount} hidden{' '}
              <button className="text-brand-600 hover:underline" onClick={() => api.unhideAll()}>
                show again
              </button>
            </>
          )}
          {' · drop folders or archives anywhere on this page to import'}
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
        <div className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-xl border-2 border-dashed border-brand-500 bg-brand-50">
          <div className="flex flex-col items-center gap-2 text-brand-700">
            <Upload size={36} />
            <div className="font-medium">
              Drop dump folders or archives to import
              {targetLoc && locations.length > 1 ? ` into ${targetLoc.name}` : ''}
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
      className="px-2 py-2 font-medium"
      aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}
    >
      <button
        className={cx(
          'inline-flex items-center gap-1 uppercase tracking-wide hover:text-gray-800',
          active && 'text-gray-800'
        )}
        title={
          active
            ? `Sorted by ${what}, ${sort.desc ? 'newest' : 'oldest'} first. Click for ${sort.desc ? 'oldest' : 'newest'} first.`
            : `Sort by ${what}, newest first`
        }
        onClick={() => onSort(k)}
      >
        {label}
        <Icon size={12} className={active ? '' : 'opacity-40'} />
      </button>
    </th>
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
    <aside className="flex w-[400px] shrink-0 flex-col border-l border-gray-200 bg-gray-50">
      <div className="border-b border-gray-200 p-4">
        <div className="font-mono text-sm text-gray-900 selectable">{dump.name}</div>
        <button
          className="mt-1 block w-full truncate text-left text-xs text-brand-600 hover:underline"
          title={dump.path}
          onClick={() => api.openPath(dump.path)}
        >
          {dump.path}
        </button>
        <div className="mt-3 flex gap-2">
          <Button variant="primary" icon={<Play size={15} />} onClick={() => newAnalysis(dump.id)}>
            New analysis
          </Button>
          <Button icon={<FolderOpen size={15} />} onClick={() => api.openPath(dump.path)}>
            Open
          </Button>
          <Button
            variant="ghost"
            icon={<Trash2 size={15} />}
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
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-sm">
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500">Location</h3>
            <button
              className="text-xs text-brand-600 hover:underline"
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

        <section className="space-y-1.5">
          <h3 className="text-xs font-medium uppercase tracking-wide text-gray-500">Robot type</h3>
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
            <div className="space-y-1.5">
              <p className="text-xs text-amber-700">
                No robot type matches
                {model ? (
                  <>
                    {' '}
                    model <span className="font-mono">{model.model}</span>
                  </>
                ) : (
                  ' this dump (it has no params-v9.json)'
                )}
                . Pick one above, or create a type for it.
              </p>
              {model && (
                <Button
                  size="sm"
                  icon={<Plus size={13} />}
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

        <VosErrorsPanel dump={dump} />

        <section>
          <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-gray-500">
            Details
          </h3>
          <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-[13px] selectable">
            <dt className="text-gray-500">IP</dt>
            <dd>
              <span className="font-mono">{dump.ip ?? '—'}</span>
              {dump.ipSource && (
                <span className="ml-2 text-xs text-gray-500" title={IP_SOURCE[dump.ipSource].title}>
                  from {IP_SOURCE[dump.ipSource].label}
                </span>
              )}
            </dd>
            <dt className="text-gray-500">Collected</dt>
            <dd>{formatCollected(dump.collectedAt)}</dd>
            <dt className="text-gray-500">Robot code</dt>
            <dd className="font-mono">{r.robotCode ?? '—'}</dd>
            <dt className="text-gray-500">Type name</dt>
            <dd>
              {[r.robotTypeName, r.robotType, r.robotTypeCode].filter(Boolean).join(' · ') || '—'}
            </dd>
            <dt className="text-gray-500">AGV model</dt>
            <dd>{r.agvModel ?? '—'}</dd>
            <dt className="text-gray-500">Source</dt>
            <dd>{SOURCE_LABEL[dump.source]}</dd>
            {dump.archivePath && (
              <>
                <dt className="text-gray-500">Archive</dt>
                <dd className="truncate font-mono text-xs" title={dump.archivePath}>
                  {dump.archivePath}
                </dd>
              </>
            )}
            {mainVersions.map((k) => (
              <div key={k} className="contents">
                <dt className="truncate text-gray-500">{k}</dt>
                <dd className="truncate font-mono text-xs">{dump.versions[k]}</dd>
              </div>
            ))}
          </dl>
          {Object.keys(dump.versions).length > mainVersions.length && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-gray-600">
                All {Object.keys(dump.versions).length} component versions
              </summary>
              <dl className="mt-1 grid grid-cols-[150px_1fr] gap-x-3 gap-y-0.5 selectable">
                {Object.entries(dump.versions).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="truncate text-gray-500">{k}</dt>
                    <dd className="truncate font-mono">{v}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
        </section>

        {dump.modules.length > 0 && (
          <section>
            <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-gray-500">
              Log modules
            </h3>
            <div className="flex flex-wrap gap-1">
              {dump.modules.map((m) => (
                <Badge key={m}>{m}</Badge>
              ))}
            </div>
          </section>
        )}

        <section>
          <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-gray-500">
            Notes
          </h3>
          <textarea
            className={cx(inputCls, 'h-20 resize-y')}
            placeholder="What happened on site, ticket number, fault code…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => notes !== dump.notes && api.setDumpNotes(dump.id, notes)}
          />
        </section>

        <section>
          <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-gray-500">
            Analyses ({forDump.length})
          </h3>
          {forDump.length === 0 && <p className="text-xs text-gray-500">None yet.</p>}
          <div className="space-y-1">
            {forDump.map((a) => (
              <button
                key={a.id}
                onClick={() => go({ page: 'analyses', analysisId: a.id })}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-gray-100"
              >
                <StatusDot status={a.status} />
                <span className="flex-1 truncate">{a.title}</span>
                <span className="text-xs text-gray-500">{timeAgo(a.createdAt)}</span>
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
        status === 'done' && 'bg-green-500',
        status === 'error' && 'bg-red-500',
        status === 'stopped' && 'bg-amber-500'
      )}
      title={status}
    />
  )
}
