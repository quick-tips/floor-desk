import { AlertTriangle, ChevronDown, Loader2, Map as MapIcon, RefreshCw } from "lucide-react";
import type { FloorMap, VosMapRobot } from "../../../shared/types";
import { Button } from "./ui";
import { cx, inputSmall } from "../lib/cls";
import { formatDateTime } from "../lib/format";
import { robotName } from "../lib/mapSpots";
import { usePopover } from "../lib/usePopover";
import { t } from "../lib/i18n";

/**
 * Which floor map the error map is drawn on and which robot it was read from, over its corner. Opened,
 * it reads the map again, or takes it from another robot: at a site with several floors, one of the
 * floor in question.
 */
export default function FloorMapSource({
  floor,
  reading,
  error,
  robots,
  onRead
}: {
  /** Undefined until it is known whether there is one. */
  floor: FloorMap | null | undefined
  reading: boolean
  error: string
  robots: VosMapRobot[]
  /** See api.vosReadFloorMap. */
  onRead: (ip?: string) => void
}): React.JSX.Element {
  const { root, open, setOpen } = usePopover<HTMLDivElement>()
  const from = floor && (floor.robot.code || floor.robot.ip)
  const withIp = robots
    .filter((r) => r.robot.ip)
    .sort((a, b) => robotName(a).localeCompare(robotName(b), undefined, { numeric: true }))
  return (
    <div ref={root} className="absolute left-3 top-3 max-w-[min(340px,calc(100%-72px))]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex max-w-full items-center gap-1.5 rounded-[8px] border border-black/[0.1] bg-white/95 px-2.5 py-1.5 text-[12px] text-gray-700 shadow-[0_1px_3px_rgba(0,0,0,0.08)] transition-colors hover:text-gray-900"
      >
        {reading ? (
          <Loader2 size={13} className="shrink-0 animate-spin text-brand-500" />
        ) : error ? (
          <AlertTriangle size={13} className="shrink-0 text-amber-600" />
        ) : (
          <MapIcon size={13} className="shrink-0 text-gray-500" />
        )}
        <span className="truncate">
          {floor
            ? [floor.map.name, t('from {robot}', { robot: from ?? '' })].filter(Boolean).join(' · ')
            : reading || floor === undefined
              ? t('Reading the floor map from a robot…')
              : t('No floor map')}
        </span>
        <ChevronDown size={12} className="shrink-0 text-gray-500" />
      </button>

      {open && (
        <div className="mac-popover mt-1.5 w-[320px] max-w-full space-y-2.5 rounded-[10px] bg-white/[0.98] p-3 text-[12px] text-gray-700 backdrop-blur-2xl">
          <p className="leading-snug">
            {floor
              ? t('The floor map as {robot} has it, read {time}.', {
                  robot: from ?? '',
                  time: formatDateTime(new Date(floor.readAt).toISOString())
                })
              : t('The floor map is read from one of the robots online.')}
          </p>
          {error && (
            <p className="selectable leading-snug text-red-700">
              {t('It could not be read: {error}', { error })}
            </p>
          )}
          <Button
            size="sm"
            disabled={reading}
            icon={<RefreshCw size={12} className={cx(reading && 'animate-spin')} />}
            onClick={() => onRead()}
          >
            {t('Read it again')}
          </Button>
          <label className="block space-y-1">
            <span className="block text-gray-500">
              {t('Another floor or map? Take it from a robot there:')}
            </span>
            <select
              className={cx(inputSmall, 'w-full')}
              disabled={reading}
              value={floor?.chosen ? floor.robot.ip : ''}
              onChange={(e) => onRead(e.target.value)}
            >
              <option value="">{t('Any robot online')}</option>
              {withIp.map((r) => (
                <option key={r.robot.ip} value={r.robot.ip} disabled={r.robot.status === 0}>
                  {robotName(r)}
                  {r.robot.status === 0 ? ` (${t('offline')})` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  )
}
