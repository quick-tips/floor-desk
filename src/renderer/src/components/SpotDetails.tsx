import { type ReactNode, useState } from 'react'
import { ArrowLeft, ChevronRight, Download, GanttChart, Info, ZoomIn } from 'lucide-react'
import type { PathMap } from '../../../shared/pathMap'
import type { VosErrorMap, VosMapError } from '../../../shared/types'
import { faultInstants, sameFault, wallHere } from '../../../shared/vos'
import ErrorLogButton from './ErrorLogButton'
import RobotLogsDialog from './RobotLogsDialog'
import { cx } from '../lib/cls'
import { formatDuration } from '../lib/format'
import { countBy, type MapSpot, placeName, pointType, robotName } from '../lib/mapSpots'
import { useNav } from '../lib/nav'
import { faultEvent, logsRobotOf } from '../lib/robot'
import { t } from '../lib/i18n'

const PAGE = 50
/** One robot with this share of a spot's errors is pointed out, from this many errors on. */
const ONE_ROBOT_SHARE = 0.75
const ONE_ROBOT_LEAST = 4

/** How long an error lasted, ms; one still active, until now. */
function lasted(e: VosMapError): number {
  const span = faultInstants(e.fault)
  return span ? Math.max(0, Math.min(span[1], Date.now()) - span[0]) : 0
}

/**
 * One spot of the error map: where it is, and which errors and robots it is about. Without a `spot`,
 * the same about errors that have no place on the map.
 */
export default function SpotDetails({
  spot,
  title,
  errors,
  map,
  data,
  locationId,
  onBack,
  onZoom
}: {
  spot: MapSpot | null
  title: string
  /** Newest first. */
  errors: VosMapError[]
  map: PathMap | null
  data: VosErrorMap
  locationId: string
  onBack: () => void
  onZoom?: () => void
}): React.JSX.Element {
  const [shown, setShown] = useState(PAGE)
  const [opened, setOpened] = useState<string | null>(null)
  const [logs, setLogs] = useState<VosMapError | null>(null)

  const main = spot && map?.points[spot.places[0].place.point]
  const places = spot?.places.map((p) => p.place) ?? []
  // several squares beside one point go by the same name: they are one row
  const points = countBy(spot?.errors ?? [], (e) => placeName(map, e.place))
  const robots = countBy(errors, (e) => e.robot)
  const most = robots[0]
  const oneRobot =
    !!spot &&
    errors.length >= ONE_ROBOT_LEAST &&
    robots.length > 0 &&
    most.count / errors.length >= ONE_ROBOT_SHARE
  const inError = errors.reduce((ms, e) => ms + lasted(e), 0)
  const first = errors[errors.length - 1]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-black/[0.07] px-3.5 pb-3 pt-2.5">
        <button
          type="button"
          onClick={onBack}
          className="-ml-1.5 mb-1.5 inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[12px] font-medium text-brand-600 transition-colors hover:bg-brand-500/[0.09]"
        >
          <ArrowLeft size={13} />
          {t('All spots')}
        </button>
        <div className="flex items-start gap-2">
          <div className="selectable min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <h2
                className={cx(
                  'text-[15px] font-semibold tracking-[-0.01em] text-gray-900',
                  spot && 'font-mono'
                )}
              >
                {title}
              </h2>
              {main && <span className="text-[12px] text-gray-500">{pointType(main.type)}</span>}
            </div>
            {spot && (
              <div className="mt-0.5 text-[11.5px] text-gray-500 tabular-nums">
                {main?.barCode && <>{t('QR {qr}', { qr: main.barCode })} · </>}
                {Math.round(spot.x)}, {Math.round(spot.y)} mm
              </div>
            )}
          </div>
          {onZoom && (
            <button
              type="button"
              onClick={onZoom}
              className="inline-flex shrink-0 items-center gap-1 rounded-[7px] border border-black/[0.11] bg-white px-2 py-1 text-[12px] font-medium text-gray-900 shadow-[0_0.5px_1px_rgba(0,0,0,0.06)] transition-colors hover:bg-gray-50"
            >
              <ZoomIn size={13} />
              {t('Zoom in')}
            </button>
          )}
        </div>
        {errors.length > 0 && (
          <dl className="mt-2.5 grid grid-cols-3 gap-2">
            <Fact label={t('Errors')}>{errors.length}</Fact>
            <Fact label={t('Robots')}>{robots.length}</Fact>
            <Fact label={t('Time in error')}>{formatDuration(inError)}</Fact>
          </dl>
        )}
        {first && (
          <p className="mt-2 text-[11.5px] text-gray-500 tabular-nums">
            {t('First {first}, last {last}', {
              first: wallHere(first.at).slice(5, 16),
              last: wallHere(errors[0].at).slice(5, 16)
            })}
          </p>
        )}
        {oneRobot && (
          <p className="mt-2 flex gap-1.5 rounded-[8px] bg-black/[0.04] px-2.5 py-1.5 text-[11.5px] leading-snug text-gray-700">
            <Info size={13} className="mt-px shrink-0 text-gray-500" />
            {t(
              "{count} of {n} are one robot's, {robot}: the robot may be the cause, not the spot.",
              {
                count: most.count,
                n: errors.length,
                robot: robotName(data.robots[most.key])
              }
            )}
          </p>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3">
        <Bars
          title={t('Error codes')}
          rows={countBy(errors, (e) => e.fault.code).map(({ key, count }) => ({
            key,
            label: key || t('(no code)'),
            note: data.codes[key],
            count
          }))}
        />
        <Bars
          title={t('Robots')}
          rows={robots.map(({ key, count }) => ({
            key: String(key),
            label: robotName(data.robots[key]),
            note: data.robots[key]?.robot.ip,
            count
          }))}
        />
        {points.length > 1 && (
          <Bars
            title={t('Points')}
            rows={points.map(({ key, count }) => {
              const place = places.find((p) => placeName(map, p) === key)
              const p = place && map?.points[place.point]
              return {
                key,
                label: key,
                note: [p && pointType(p.type), p?.barCode && t('QR {qr}', { qr: p.barCode })]
                  .filter(Boolean)
                  .join(' · '),
                count
              }
            })}
          />
        )}

        <section>
          <h3 className="mb-1 text-[11.5px] font-semibold text-gray-500">{t('Errors')}</h3>
          <ul className="-mx-1.5">
            {errors.slice(0, shown).map((e) => {
              const key = `${e.robot}|${sameFault(e.fault)}`
              return (
                <ErrorRow
                  key={key}
                  error={e}
                  data={data}
                  locationId={locationId}
                  open={opened === key}
                  onToggle={() => setOpened(opened === key ? null : key)}
                  onLogs={() => setLogs(e)}
                />
              )
            })}
          </ul>
          {errors.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + PAGE)}
              className="mt-1 w-full rounded-[8px] px-2.5 py-1.5 text-[12px] font-medium text-brand-600 transition-colors hover:bg-brand-500/[0.08]"
            >
              {t('Show {n} more', { n: Math.min(PAGE, errors.length - shown) })}
            </button>
          )}
        </section>
      </div>

      {logs && (
        <RobotLogsDialog
          robot={logsRobotOf(data.robots[logs.robot].robot)}
          locationId={locationId}
          at={wallHere(logs.at)}
          faultCodes={logs.fault.code}
          event={faultEvent(data.robots[logs.robot].robot, logs.fault)}
          onClose={() => setLogs(null)}
        />
      )}
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] text-gray-500">{label}</dt>
      <dd className="truncate text-[15px] font-semibold text-gray-900">{children}</dd>
    </div>
  )
}

const BARS = 5

/** Counts as bars on one baseline, the most first; the rest behind a button. */
function Bars({
  title,
  rows
}: {
  title: string
  rows: { key: string; label: string; note?: string; count: number }[]
}): React.JSX.Element | null {
  const [all, setAll] = useState(false)
  if (!rows.length) return null
  const top = rows[0].count
  return (
    <section>
      <h3 className="mb-1.5 text-[11.5px] font-semibold text-gray-500">{title}</h3>
      <ul className="space-y-1.5">
        {rows.slice(0, all ? undefined : BARS).map((r) => (
          <li key={r.key} title={r.note}>
            <div className="flex items-baseline gap-2 text-[12px]">
              <span className="selectable shrink-0 font-mono text-gray-900">{r.label}</span>
              <span className="min-w-0 flex-1 truncate text-[11.5px] text-gray-500">{r.note}</span>
              <span className="font-medium text-gray-900 tabular-nums">{r.count}</span>
            </div>
            <div className="mt-0.5 h-1.5">
              <div
                className="h-full min-w-1 rounded-r-[3px] bg-brand-500"
                style={{ width: `${(r.count / top) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
      {rows.length > BARS && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-1.5 text-[11.5px] font-medium text-brand-600 hover:underline"
        >
          {all ? t('Show fewer') : t('Show all {n}', { n: rows.length })}
        </button>
      )}
    </section>
  )
}

/** One error: when, which robot and what; opened, all about it and where to go on from there. */
function ErrorRow({
  error: e,
  data,
  locationId,
  open,
  onToggle,
  onLogs
}: {
  error: VosMapError
  data: VosErrorMap
  locationId: string
  open: boolean
  onToggle: () => void
  onLogs: () => void
}): React.JSX.Element {
  const { go } = useNav()
  const { robot } = data.robots[e.robot]
  const f = e.fault
  const active = f.state === 1 && !f.endTime
  const action =
    'inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap text-brand-600 transition-colors hover:bg-brand-500/[0.09]'
  return (
    <li className={cx('rounded-[8px]', open && 'bg-white shadow-[0_0_0_0.5px_rgba(0,0,0,0.1)]')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-start gap-1.5 rounded-[8px] px-1.5 py-1.5 text-left transition-colors hover:bg-black/[0.04]"
      >
        <ChevronRight
          size={12}
          className={cx(
            'mt-[3px] shrink-0 text-gray-400 transition-transform',
            open && 'rotate-90'
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2 text-[12px]">
            <span className="font-mono text-gray-900">{f.code || t('(no code)')}</span>
            <span className="min-w-0 truncate font-mono text-[11.5px] text-gray-600">
              {robotName(data.robots[e.robot])}
            </span>
            <span className="flex-1" />
            <span className="shrink-0 text-[11px] text-gray-500 tabular-nums">
              {wallHere(e.at).slice(5, 16)}
            </span>
          </span>
          {f.desc && !open && (
            <span className="block truncate text-[11.5px] text-gray-500">{f.desc}</span>
          )}
        </span>
      </button>
      {open && (
        <div className="px-2 pb-2 pl-6 text-[11.5px] text-gray-600">
          <div className="selectable space-y-0.5">
            {f.desc && <p>{f.desc}</p>}
            <p className="tabular-nums">
              {active ? t('still active') : formatDuration(lasted(e))}
              {f.x && f.y && ` · ${t('at {position}', { position: `${f.x}, ${f.y}` })}`}
            </p>
            {e.related.map((code) => (
              <p key={code}>
                <span className="font-mono">+ {code}</span> {data.codes[code]}
              </p>
            ))}
          </div>
          <div className="-ml-1.5 mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5">
            <button
              type="button"
              className={action}
              title={t("This robot's Error History, around this error")}
              onClick={() => go({ page: 'vos', robot, at: wallHere(e.at), mark: 'error' })}
            >
              <GanttChart size={12} />
              {t('Timeline')}
            </button>
            <ErrorLogButton robot={robot} fault={f} locationId={locationId} />
            <button
              type="button"
              className={action}
              title={t(
                "The robot's own logs around this error's start (as Robot Logs → Download), and analyze them"
              )}
              onClick={onLogs}
            >
              <Download size={12} />
              {t('Robot logs')}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}
