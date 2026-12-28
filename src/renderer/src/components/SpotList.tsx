import { useState } from 'react'
import type { PathMap } from '../../../shared/pathMap'
import type { VosErrorMap } from '../../../shared/types'
import { countBy, type MapSpot, placeName, pointType } from '../lib/mapSpots'
import type { SpotScale } from '../lib/spotScale'
import { cx } from '../lib/cls'
import { timeAgo } from '../lib/format'
import { t, tp } from '../lib/i18n'

const PAGE = 60

/** The error map's spots, the worst first: everything the circles on the map say, as a list. */
export default function SpotList({
  spots,
  map,
  data,
  scale,
  hovered,
  onHover,
  onOpen
}: {
  spots: MapSpot[]
  map: PathMap | null
  data: VosErrorMap
  scale: SpotScale
  hovered: string | null
  onHover: (key: string | null) => void
  onOpen: (spot: MapSpot) => void
}): React.JSX.Element {
  const [shown, setShown] = useState(PAGE)
  return (
    <div>
      <ol className="space-y-0.5">
        {spots.slice(0, shown).map((s) => {
          const codes = countBy(s.errors, (e) => e.fault.code)
          const robots = new Set(s.errors.map((e) => e.robot)).size
          const top = codes[0].key
          const point = map?.points[s.places[0].place.point]
          return (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => onOpen(s)}
                onPointerEnter={() => onHover(s.key)}
                onPointerLeave={() => onHover(null)}
                onFocus={() => onHover(s.key)}
                onBlur={() => onHover(null)}
                className={cx(
                  'flex w-full items-start gap-2.5 rounded-[9px] px-2.5 py-2 text-left transition-colors outline-none hover:bg-black/[0.045] focus-visible:bg-black/[0.045]',
                  hovered === s.key && 'bg-black/[0.045]'
                )}
              >
                <span
                  className="mt-0.5 flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1.5 text-[12px] font-semibold tabular-nums"
                  style={{
                    background: scale.fill(s.errors.length),
                    color: scale.ink(s.errors.length)
                  }}
                  title={tp(s.errors.length, '{n} error', '{n} errors')}
                >
                  {s.errors.length}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate font-mono text-[12.5px] font-medium text-gray-900">
                      {placeName(map, s.places[0].place)}
                    </span>
                    {point && (
                      <span className="truncate text-[11px] text-gray-500">
                        {pointType(point.type)}
                      </span>
                    )}
                    <span className="flex-1" />
                    <span className="shrink-0 text-[11px] text-gray-500 tabular-nums">
                      {timeAgo(new Date(s.errors[0].at).toISOString())}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11.5px] text-gray-600">
                    <span className="font-mono">{top || t('(no code)')}</span>{' '}
                    {data.codes[top] ?? ''}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-gray-500">
                    {tp(robots, '{n} robot', '{n} robots')}
                    {codes.length > 1 &&
                      ` · ${tp(codes.length - 1, '{n} other code', '{n} other codes')}`}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      {spots.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-1 w-full rounded-[8px] px-2.5 py-2 text-[12px] font-medium text-brand-600 transition-colors hover:bg-brand-500/[0.08]"
        >
          {t('Show {n} more', { n: Math.min(PAGE, spots.length - shown) })}
        </button>
      )}
    </div>
  )
}
