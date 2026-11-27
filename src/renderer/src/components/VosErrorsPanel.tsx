import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  FileJson,
  History,
  Loader2,
  Play,
  RefreshCw,
  Settings as SettingsIcon
} from 'lucide-react'
import type { Dump, VosErrors, VosFault, VosRobot } from '../../../shared/types'
import {
  faultsInWindow,
  faultStateLabel,
  faultWindow,
  msToWall,
  VOS_AFTER_MINUTES,
  VOS_MARGIN_HOURS,
  wallToMs
} from '../../../shared/vos'
import { Button } from './ui'
import ErrorLogButton from './ErrorLogButton'
import { cx, inputCls } from '../lib/cls'
import { api, locationById, useSettings } from '../lib/hooks'
import { timeAgo } from '../lib/format'
import { useNav } from '../lib/nav'

const MAX_SHOWN = 300

const faultKey = (f: VosFault): string => `${f.code}|${f.startTime}|${f.endTime}|${f.desc}`

/** "HH:mm:ss" on the collection day, "MM-DD HH:mm:ss" otherwise. */
function shortTime(t: string | null, day: string | undefined): string {
  if (!t) return '—'
  const s = t.slice(0, 19)
  return day && s.startsWith(day) ? s.slice(11) : s.slice(5)
}

/** The robot's VOS Error History around the dump's collection time, in the dump detail panel. */
export default function VosErrorsPanel({ dump }: { dump: Dump }): React.JSX.Element {
  const settings = useSettings()
  const { go, newAnalysis } = useNav()
  const [data, setData] = useState<VosErrors | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [scope, setScope] = useState<'window' | 'all'>('window')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [editVin, setEditVin] = useState(false)
  const [vin, setVin] = useState('')

  const reload = useCallback(
    () =>
      api.getVosErrors(dump.id).then((d) => {
        setData(d)
        setLoaded(true)
      }),
    [dump.id]
  )
  useEffect(() => {
    void reload()
    return api.on('vos:changed', (id) => {
      if (id === dump.id) void reload()
    })
  }, [dump.id, reload])

  const fetchNow = useCallback(
    async (newVin?: string): Promise<void> => {
      setBusy(true)
      try {
        setData(await api.fetchVosErrors(dump.id, newVin))
        setPicked(new Set())
        setEditVin(false)
      } catch (e) {
        setData((d) => ({
          dumpId: dump.id,
          fetchedAt: new Date().toISOString(),
          robot: d?.robot ?? null,
          faults: d?.faults ?? [],
          error: e instanceof Error ? e.message : String(e)
        }))
      } finally {
        setBusy(false)
      }
    },
    [dump.id]
  )

  const loc = locationById(settings, dump.locationId)
  const configured = !!loc?.vosServer.trim()
  const autoFetch = !!settings?.vosAutoFetch
  // First time a dump is opened: fetch on our own. A failed fetch is cached too, so this runs once.
  useEffect(() => {
    if (loaded && !data && configured && autoFetch) void fetchNow()
  }, [loaded, data, configured, autoFetch, fetchNow])

  const hours = settings?.vosHoursBefore ?? 2
  const win = useMemo(
    () => (dump.collectedAt ? faultWindow(dump.collectedAt, hours) : null),
    [dump.collectedAt, hours]
  )
  const all = useMemo(() => data?.faults ?? [], [data])
  const inWindow = useMemo(() => (win ? faultsInWindow(all, win) : all), [all, win])
  const shown = (scope === 'window' ? inWindow : all).slice(0, MAX_SHOWN)
  const total = scope === 'window' ? inWindow.length : all.length
  const collected = wallToMs(dump.collectedAt)
  // rows are newest first: the collection marker goes before the first row that started before it
  const markerAt =
    collected === null ? -1 : shown.findIndex((f) => (wallToMs(f.startTime) ?? 0) <= collected)
  const day = dump.collectedAt?.slice(0, 10)

  const pickedFaults = all.filter((f) => picked.has(faultKey(f)))
  const toggle = (f: VosFault): void => {
    const next = new Set(picked)
    const k = faultKey(f)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    setPicked(next)
  }
  const analyzePicked = (): void => {
    const oldestFirst = [...pickedFaults].reverse()
    newAnalysis(dump.id, {
      template: 'fault',
      faultCodes: [...new Set(oldestFirst.map((f) => f.code).filter(Boolean))].join(', '),
      incidentTime: oldestFirst[0]?.startTime?.slice(0, 19) ?? ''
    })
  }

  const heading = (
    <div className="mb-1.5 flex items-center gap-2">
      <h3 className="flex-1 text-xs font-medium uppercase tracking-wide text-gray-500">
        VOS errors{data?.robot && ` (${inWindow.length})`}
      </h3>
      {configured && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          icon={<RefreshCw size={12} className={busy ? 'animate-spin' : ''} />}
          onClick={() => fetchNow()}
        >
          {data ? 'Refresh' : 'Fetch'}
        </Button>
      )}
    </div>
  )

  if (!settings || !loaded) return <section>{heading}</section>

  if (!configured) {
    return (
      <section>
        {heading}
        <p className="text-xs text-gray-500">
          Connect VOS (Vehicle Operation Suit) for {loc?.name ?? 'this location'} to see this
          robot&apos;s Error History here and give it to the agent.
        </p>
        <Button
          size="sm"
          className="mt-1.5"
          icon={<SettingsIcon size={12} />}
          onClick={() => go({ page: 'locations', locationId: dump.locationId })}
        >
          Set up VOS
        </Button>
      </section>
    )
  }

  const notMatched = !!data?.error && !data.robot
  const robot = data?.robot ?? null

  return (
    <section>
      {heading}

      {!data && (
        <p className="flex items-center gap-1.5 text-xs text-gray-500">
          {busy ? (
            <>
              <Loader2 size={12} className="animate-spin" /> Fetching from VOS…
            </>
          ) : (
            'Not fetched yet.'
          )}
        </p>
      )}

      {data?.robot && (
        <div className="mb-1.5 flex flex-wrap items-center gap-x-2 text-xs text-gray-600 selectable">
          <span>
            VIN <span className="font-mono text-gray-800">{data.robot.vin}</span>
          </span>
          {data.robot.code && <span className="font-mono">{data.robot.code}</span>}
          {data.robot.ip && <span className="font-mono">{data.robot.ip}</span>}
          {data.vinOverride && <span className="text-amber-700">set by hand</span>}
          <button
            className="text-brand-600 hover:underline"
            onClick={() => {
              setVin(data.vinOverride ?? '')
              setEditVin(!editVin)
            }}
          >
            {editVin ? 'cancel' : 'change'}
          </button>
          <span className="flex-1" />
          <button
            className="inline-flex items-center gap-1 text-brand-600 hover:underline"
            title="This robot's Error History on a timeline, marked at this dump's collection time"
            onClick={async () => {
              if (settings.activeLocationId !== dump.locationId) {
                await api.setActiveLocation(dump.locationId)
              }
              go({ page: 'vos', robot: data.robot ?? undefined, at: dump.collectedAt })
            }}
          >
            <History size={11} /> Timeline
          </button>
        </div>
      )}

      {data?.error && (
        <div className="mb-1.5 flex gap-1.5 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-700">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="selectable">{data.error}</div>
            {data.faults.length > 0 && (
              <div className="mt-0.5 text-red-600">Showing the errors fetched before.</div>
            )}
            {/Settings|Locations/.test(data.error) && (
              <button
                className="mt-1 text-brand-600 hover:underline"
                onClick={() => go({ page: 'locations', locationId: dump.locationId })}
              >
                Open Locations
              </button>
            )}
          </div>
        </div>
      )}

      {(notMatched || editVin) && (
        <form
          className="mb-2 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            void fetchNow(vin)
          }}
        >
          <input
            className={cx(inputCls, 'py-1 font-mono text-xs')}
            placeholder="Robot VIN as shown in VOS"
            value={vin}
            onChange={(e) => setVin(e.target.value)}
          />
          <Button size="sm" type="submit" disabled={busy || !vin.trim()}>
            Use VIN
          </Button>
          {data?.vinOverride && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => fetchNow('')}>
              Match by IP
            </Button>
          )}
        </form>
      )}

      {data && robot && (
        <>
          {win && (
            <div className="mb-1.5 flex gap-1">
              {(
                [
                  ['window', `−${hours} h … +${VOS_AFTER_MINUTES} min`, inWindow.length],
                  ['all', `±${VOS_MARGIN_HOURS} h`, all.length]
                ] as const
              ).map(([id, label, n]) => (
                <button
                  key={id}
                  onClick={() => setScope(id)}
                  className={cx(
                    'rounded-full border px-2 py-0.5 text-[11px]',
                    scope === id
                      ? 'border-brand-400 bg-brand-50 text-brand-700'
                      : 'border-gray-300 text-gray-600 hover:text-gray-800'
                  )}
                  title={
                    id === 'window'
                      ? 'Errors active between these times around the collection'
                      : 'Everything fetched around the collection'
                  }
                >
                  {label} · {n}
                </button>
              ))}
            </div>
          )}

          {shown.length === 0 ? (
            <p className="text-xs text-gray-500">
              {all.length === 0
                ? `VOS recorded no errors for this robot${collected !== null ? ` from ${msToWall(collected - (hours + VOS_MARGIN_HOURS) * 3600e3)} to ${msToWall(collected + VOS_MARGIN_HOURS * 3600e3)}` : ''}.`
                : `No errors close to the collection time, but ${all.length} within ±${VOS_MARGIN_HOURS} h. If the VOS clock is in another time zone, look at all of them.`}
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-md border border-gray-200">
              {shown.map((f, i) => (
                <div key={faultKey(f)}>
                  {i === markerAt && <CollectedMarker time={dump.collectedAt} />}
                  <FaultRow
                    f={f}
                    robot={robot}
                    locationId={dump.locationId}
                    day={day}
                    picked={picked.has(faultKey(f))}
                    onToggle={() => toggle(f)}
                  />
                </div>
              ))}
              {markerAt === -1 && collected !== null && <CollectedMarker time={dump.collectedAt} />}
            </div>
          )}

          {total > shown.length && (
            <p className="mt-1 text-[11px] text-gray-500">
              Showing the newest {shown.length} of {total}.
            </p>
          )}
          {data.truncated && (
            <p className="mt-1 text-[11px] text-amber-700">
              VOS has more newer errors than the app pages through; the oldest part of the range may
              be missing.
            </p>
          )}

          <div className="mt-2 flex items-center gap-2">
            {pickedFaults.length > 0 ? (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play size={12} />}
                  onClick={analyzePicked}
                >
                  Analyze {pickedFaults.length} selected
                </Button>
                <button
                  className="text-xs text-gray-500 hover:text-gray-700"
                  onClick={() => setPicked(new Set())}
                >
                  clear
                </button>
              </>
            ) : (
              shown.length > 0 && (
                <span className="text-[11px] text-gray-500">
                  Select errors to start an analysis about them. Errors close to the collection are
                  given to every analysis of this dump.
                </span>
              )
            )}
          </div>
        </>
      )}

      {data && (
        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-gray-500">
          <span>Fetched {timeAgo(data.fetchedAt)}</span>
          {data.total !== undefined && <span>· {data.total} in VOS overall</span>}
          {data.robot && !data.error && (
            <button
              className="ml-auto inline-flex items-center gap-1 hover:text-gray-700"
              title="Open the first page of VOS's answer, to check what the app read"
              onClick={() => api.openVosRaw(dump.id)}
            >
              <FileJson size={11} /> raw
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function CollectedMarker({ time }: { time?: string }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 bg-brand-50 px-2 py-0.5 text-[11px] text-brand-600">
      <span className="h-px flex-1 bg-brand-200" />
      dump collected {time?.slice(11)}
      <span className="h-px flex-1 bg-brand-200" />
    </div>
  )
}

function FaultRow({
  f,
  robot,
  locationId,
  day,
  picked,
  onToggle
}: {
  f: VosFault
  robot: VosRobot
  locationId: string
  day?: string
  picked: boolean
  onToggle: () => void
}): React.JSX.Element {
  const state = faultStateLabel(f.state)
  return (
    <label
      className={cx(
        'flex cursor-pointer items-start gap-2 border-t border-gray-200 px-2 py-1.5 first:border-t-0',
        picked ? 'bg-brand-50' : 'hover:bg-gray-100'
      )}
      title={[
        `${f.startTime ?? '?'}${f.endTime ? ` → ${f.endTime}` : ''}`,
        f.desc,
        f.x && f.y ? `position ${f.x}, ${f.y}` : ''
      ]
        .filter(Boolean)
        .join('\n')}
    >
      <input type="checkbox" className="mt-[3px] shrink-0" checked={picked} onChange={onToggle} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-mono text-gray-600">{shortTime(f.startTime, day)}</span>
          <span className="truncate font-mono text-gray-800">{f.code || '—'}</span>
          <span className="flex-1" />
          {f.level && (
            <span className="rounded bg-gray-100 px-1 text-[10px] text-gray-700">
              {/^\d+$/.test(f.level) ? `L${f.level}` : f.level}
            </span>
          )}
          {state && (
            <span className={cx('text-[10px]', f.state === 1 ? 'text-red-600' : 'text-gray-500')}>
              {state}
            </span>
          )}
          <ErrorLogButton robot={robot} fault={f} locationId={locationId} compact />
        </div>
        {(f.desc || f.duration) && (
          <div className="flex gap-2 text-[11px] text-gray-500">
            <span className="truncate">{f.desc}</span>
            <span className="flex-1" />
            {f.duration && <span className="shrink-0">{f.duration}</span>}
          </div>
        )}
      </div>
    </label>
  )
}
