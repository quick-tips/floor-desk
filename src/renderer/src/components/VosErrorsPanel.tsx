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
  collectedEpoch,
  faultInstants,
  faultsInWindow,
  faultStateLabel,
  faultWindow,
  msToWall,
  utcOffsetLabel,
  VOS_AFTER_MINUTES,
  VOS_MARGIN_HOURS,
  wallMsOf
} from '../../../shared/vos'
import { Button, SegmentedControl } from './ui'
import ErrorLogButton from './ErrorLogButton'
import { cx, inputCls } from '../lib/cls'
import { api, locationById, useSettings } from '../lib/hooks'
import { ipcError, timeAgo } from '../lib/format'
import { useNav } from '../lib/nav'
import { t } from '../lib/i18n'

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
          error: ipcError(e)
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
    () => faultWindow({ collectedAt: dump.collectedAt, utcOffsetMin: dump.utcOffsetMin }, hours),
    [dump.collectedAt, dump.utcOffsetMin, hours]
  )
  const all = useMemo(() => data?.faults ?? [], [data])
  const inWindow = useMemo(() => (win ? faultsInWindow(all, win) : all), [all, win])
  const shown = (scope === 'window' ? inWindow : all).slice(0, MAX_SHOWN)
  const total = scope === 'window' ? inWindow.length : all.length
  const collectedAt = collectedEpoch(dump)
  // the collection on this computer's clock, which the rows' times are on
  const collected = collectedAt === null ? null : wallMsOf(new Date(collectedAt))
  // rows are newest first: the collection marker goes before the first row that started before it
  const markerAt =
    collectedAt === null ? -1 : shown.findIndex((f) => (faultInstants(f)?.[0] ?? 0) <= collectedAt)
  const day = collected === null ? undefined : msToWall(collected).slice(0, 10)
  const marker = collected !== null && (
    <CollectedMarker
      time={msToWall(collected).slice(11)}
      robotTime={dump.collectedAt?.replace('T', ' ')}
      offsetMin={dump.utcOffsetMin}
    />
  )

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
    <div className="mb-2 flex items-center gap-2">
      <h3 className="flex-1 text-[11.5px] font-semibold text-gray-500">
        {data?.robot ? t('VOS errors ({n})', { n: inWindow.length }) : t('VOS errors')}
      </h3>
      {configured && (
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-2 text-[11.5px]"
          disabled={busy}
          icon={<RefreshCw size={11} className={busy ? 'animate-spin' : ''} />}
          onClick={() => fetchNow()}
        >
          {data ? t('Refresh') : t('Fetch')}
        </Button>
      )}
    </div>
  )

  if (!settings || !loaded) return <section className="mac-card p-3.5">{heading}</section>

  if (!configured) {
    return (
      <section className="mac-card p-3.5">
        {heading}
        <p className="text-[12px] leading-relaxed text-gray-500">
          {t(
            "Connect VOS (Vehicle Operation Suit) for {location} to see this robot's Error History here and give it to the agent.",
            { location: loc?.name ?? t('this location') }
          )}
        </p>
        <Button
          size="sm"
          className="mt-2"
          icon={<SettingsIcon size={12} />}
          onClick={() => go({ page: 'locations', locationId: dump.locationId })}
        >
          {t('Set up VOS')}
        </Button>
      </section>
    )
  }

  const notMatched = !!data?.error && !data.robot
  const robot = data?.robot ?? null

  return (
    <section className="mac-card p-3.5">
      {heading}

      {!data && (
        <p className="flex items-center gap-1.5 text-[12px] text-gray-500">
          {busy ? (
            <>
              <Loader2 size={12} className="animate-spin text-brand-500" />{' '}
              {t('Fetching from VOS…')}
            </>
          ) : (
            t('Not fetched yet.')
          )}
        </p>
      )}

      {data?.robot && (
        <div className="selectable mb-2 flex flex-wrap items-center gap-x-2 text-[11.5px] text-gray-600">
          <span>
            VIN <span className="font-mono font-medium text-gray-900">{data.robot.vin}</span>
          </span>
          {data.robot.code && <span className="font-mono">{data.robot.code}</span>}
          {data.robot.ip && <span className="font-mono">{data.robot.ip}</span>}
          {data.vinOverride && <span className="text-amber-700">{t('set by hand')}</span>}
          <button
            className="font-medium text-brand-600 hover:underline"
            onClick={() => {
              setVin(data.vinOverride ?? '')
              setEditVin(!editVin)
            }}
          >
            {editVin ? t('cancel') : t('change')}
          </button>
          <span className="flex-1" />
          <button
            className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline"
            title={t(
              "This robot's Error History on a timeline, marked at this dump's collection time"
            )}
            onClick={async () => {
              if (settings.activeLocationId !== dump.locationId) {
                await api.setActiveLocation(dump.locationId)
              }
              go({
                page: 'vos',
                robot: data.robot ?? undefined,
                at: collected === null ? dump.collectedAt : msToWall(collected)
              })
            }}
          >
            <History size={11} /> {t('Timeline')}
          </button>
        </div>
      )}

      {data?.error && (
        <div className="mb-2 flex gap-1.5 rounded-[8px] border border-red-500/20 bg-red-500/[0.06] p-2.5 text-[12px] text-red-700">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="selectable">{data.error}</div>
            {data.faults.length > 0 && (
              <div className="mt-0.5 text-red-600">{t('Showing the errors fetched before.')}</div>
            )}
            {/Settings|Locations|设置|站点/.test(data.error) && (
              <button
                className="mt-1 font-medium text-brand-600 hover:underline"
                onClick={() => go({ page: 'locations', locationId: dump.locationId })}
              >
                {t('Open Locations')}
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
            className={cx(inputCls, 'h-7 py-0.5 font-mono text-[12px]')}
            placeholder={t('Robot VIN as shown in VOS')}
            value={vin}
            onChange={(e) => setVin(e.target.value)}
          />
          <Button size="sm" type="submit" disabled={busy || !vin.trim()}>
            {t('Use VIN')}
          </Button>
          {data?.vinOverride && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => fetchNow('')}>
              {t('Match by IP')}
            </Button>
          )}
        </form>
      )}

      {data && robot && (
        <>
          {win && (
            <div className="mb-2">
              <SegmentedControl
                size="sm"
                value={scope}
                onChange={setScope}
                options={[
                  {
                    value: 'window',
                    label: `−${hours} h … +${VOS_AFTER_MINUTES} min · ${inWindow.length}`,
                    title: t('Errors active between these times around the collection')
                  },
                  {
                    value: 'all',
                    label: `±${VOS_MARGIN_HOURS} h · ${all.length}`,
                    title: t('Everything fetched around the collection')
                  }
                ]}
              />
            </div>
          )}

          {shown.length === 0 ? (
            <p className="text-[12px] leading-relaxed text-gray-500">
              {all.length === 0
                ? collected !== null
                  ? t('VOS recorded no errors for this robot from {from} to {to}.', {
                      from: msToWall(collected - (hours + VOS_MARGIN_HOURS) * 3600e3),
                      to: msToWall(collected + VOS_MARGIN_HOURS * 3600e3)
                    })
                  : t('VOS recorded no errors for this robot.')
                : t(
                    'No errors from {hours} h before the collection to {after} min after, but {n} within ±{margin} h.',
                    { hours, after: VOS_AFTER_MINUTES, n: all.length, margin: VOS_MARGIN_HOURS }
                  )}
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-[8px] border border-black/[0.08] bg-canvas/50">
              {shown.map((f, i) => (
                <div key={faultKey(f)}>
                  {i === markerAt && marker}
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
              {markerAt === -1 && marker}
            </div>
          )}

          {total > shown.length && (
            <p className="mt-1.5 text-[11px] text-gray-500 tabular-nums">
              {t('Showing the newest {shown} of {total}.', { shown: shown.length, total })}
            </p>
          )}
          {data.truncated && (
            <p className="mt-1.5 text-[11px] text-amber-700">
              {t(
                'VOS has more newer errors than the app pages through; the oldest part of the range may be missing.'
              )}
            </p>
          )}

          <div className="mt-2.5 flex items-center gap-2">
            {pickedFaults.length > 0 ? (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play size={11} />}
                  onClick={analyzePicked}
                >
                  {t('Analyze {n} selected', { n: pickedFaults.length })}
                </Button>
                <button
                  className="text-[11.5px] font-medium text-gray-500 hover:text-gray-800"
                  onClick={() => setPicked(new Set())}
                >
                  {t('Clear')}
                </button>
              </>
            ) : (
              shown.length > 0 && (
                <span className="text-[11px] leading-snug text-gray-500">
                  {t(
                    'Select errors to start an analysis about them. Errors close to the collection are given to every analysis of this dump.'
                  )}
                </span>
              )
            )}
          </div>
        </>
      )}

      {data && (
        <div className="mt-2 flex items-center gap-2 border-t border-black/[0.06] pt-2 text-[11px] text-gray-400 tabular-nums">
          <span>{t('Fetched {when}', { when: timeAgo(data.fetchedAt) })}</span>
          {data.total !== undefined && <span>· {t('{n} in VOS overall', { n: data.total })}</span>}
          {data.robot && !data.error && (
            <button
              className="ml-auto inline-flex items-center gap-1 text-gray-500 hover:text-gray-800"
              title={t("Open the first page of VOS's answer, to check what the app read")}
              onClick={() => api.openVosRaw(dump.id)}
            >
              <FileJson size={11} /> {t('raw')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** The collection time on this computer's clock (as the rows), the robot's own reading in the title. */
function CollectedMarker({
  time,
  robotTime,
  offsetMin
}: {
  time: string
  robotTime?: string
  offsetMin?: number
}): React.JSX.Element {
  const title = robotTime
    ? offsetMin === undefined
      ? t('Robot clock: {time} (UTC offset not found in the dump; read as this computer’s time)', {
          time: robotTime
        })
      : t('Robot clock: {time} ({offset})', { time: robotTime, offset: utcOffsetLabel(offsetMin) })
    : undefined
  return (
    <div
      className="flex items-center gap-2 bg-brand-500/[0.1] px-2.5 py-0.5 text-[10.5px] font-medium text-brand-700 tabular-nums"
      title={title}
    >
      <span className="h-px flex-1 bg-brand-500/25" />
      {t('dump collected {time}', { time })}
      <span className="h-px flex-1 bg-brand-500/25" />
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
  const state = faultStateLabel(f.state, t)
  return (
    <label
      className={cx(
        'flex cursor-pointer items-start gap-2 border-t border-black/[0.06] px-2.5 py-1.5 transition-colors first:border-t-0',
        picked ? 'bg-brand-500/[0.11]' : 'bg-white hover:bg-black/[0.03]'
      )}
      title={[
        `${f.startTime ?? '?'}${f.endTime ? ` → ${f.endTime}` : ''}`,
        f.desc,
        f.x && f.y ? t('position {x}, {y}', { x: f.x, y: f.y }) : ''
      ]
        .filter(Boolean)
        .join('\n')}
    >
      <input type="checkbox" className="mt-[3px] shrink-0" checked={picked} onChange={onToggle} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[12px]">
          <span className="font-mono text-gray-500 tabular-nums">
            {shortTime(f.startTime, day)}
          </span>
          <span className="truncate font-mono font-medium text-gray-900">{f.code || '—'}</span>
          <span className="flex-1" />
          {f.level && (
            <span className="rounded-full bg-black/[0.05] px-1.5 py-[1px] text-[10px] font-medium text-gray-600">
              {/^\d+$/.test(f.level) ? `L${f.level}` : f.level}
            </span>
          )}
          {state && (
            <span
              className={cx(
                'text-[10.5px] font-medium',
                f.state === 1 ? 'text-red-600' : 'text-gray-400'
              )}
            >
              {state}
            </span>
          )}
          <ErrorLogButton robot={robot} fault={f} locationId={locationId} compact />
        </div>
        {(f.desc || f.duration) && (
          <div className="mt-0.5 flex gap-2 text-[11px] text-gray-500">
            <span className="truncate">{f.desc}</span>
            <span className="flex-1" />
            {f.duration && <span className="shrink-0 tabular-nums">{f.duration}</span>}
          </div>
        )}
      </div>
    </label>
  )
}
