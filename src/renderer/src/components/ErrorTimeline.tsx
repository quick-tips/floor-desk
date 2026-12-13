import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { VosFault } from '../../../shared/types'
import { faultSpan, faultStateLabel, msToWall, sameFault, wallToMs } from '../../../shared/vos'
import { cx } from '../lib/cls'
import { t, tp } from '../lib/i18n'

// Errors on a time axis: one lane per error code (in order of first occurrence), a bar from each
// error's start to its end, and an "errors started" strip on top. Times are wall-clock ms (wallToMs).

export const COLOR_CLEARED = '#007aff'
export const COLOR_ACTIVE = '#ff3b30'
const COLOR_DENSITY = '#aeaeb2'
const SURFACE = '#ffffff' // the page behind the chart: the 2px ring around marks

const LABEL_W = 176
const AXIS_H = 30
const LANE_H = 26
const BAR_H = 10
const DOT = 8
const DENSITY_H = 38
const DENSITY_MAX = 26

const MIN = 60e3
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const STEPS = [
  MIN,
  2 * MIN,
  5 * MIN,
  10 * MIN,
  15 * MIN,
  30 * MIN,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY
]

/** The smallest step that keeps at most `max` intervals across the span. */
function stepFor(span: number, max: number): number {
  return STEPS.find((s) => span / s <= Math.max(1, max)) ?? STEPS[STEPS.length - 1]
}

const hhmm = (ms: number): string => msToWall(ms).slice(11, 16)
const mmdd = (ms: number): string => msToWall(ms).slice(5, 10)

/** "08:14:03" on the same day as `ref`, "11-22 08:14:03" otherwise. */
function when(t: string | null, ref?: string | null): string {
  if (!t) return '?'
  const s = t.slice(0, 19)
  return ref && s.slice(0, 10) === ref.slice(0, 10) ? s.slice(11) : s.slice(5)
}

/** `round`: a whole number of the larger unit leaves the smaller one out ("5 min", not "5 min 0 s"). */
function durationText(ms: number, round = false): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return t('{n} s', { n: s })
  const m = Math.floor(s / 60)
  if (m < 60) {
    return round && s % 60 === 0 ? t('{n} min', { n: m }) : t('{m} min {s} s', { m, s: s % 60 })
  }
  const h = Math.floor(m / 60)
  if (h < 48) {
    return round && m % 60 === 0 ? t('{n} h', { n: h }) : t('{h} h {m} min', { h, m: m % 60 })
  }
  const d = Math.floor(h / 24)
  return round && h % 24 === 0 ? t('{n} d', { n: d }) : t('{d} d {h} h', { d, h: h % 24 })
}

interface Placed {
  f: VosFault
  start: number
  end: number
  active: boolean
}

interface Lane {
  code: string
  desc: string
  items: Placed[]
}

type TipBody =
  { kind: 'fault'; p: Placed } | { kind: 'bucket'; from: number; to: number; count: number }
type Tip = TipBody & { x: number; y: number }

export default function ErrorTimeline({
  faults,
  from,
  to,
  now,
  marker,
  selected,
  onSelect
}: {
  faults: VosFault[]
  from: number
  to: number
  /** Errors still active are drawn up to this time. */
  now: number
  marker?: { at: number; label: string }
  selected: VosFault | null
  onSelect: (f: VosFault) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const plotRef = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const [hoverX, setHoverX] = useState<number | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)

  useLayoutEffect(() => {
    const el = plotRef.current
    if (!el) return
    // the observer also reports the initial size
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const span = to - from
  // match by content: a refetch (new window) returns new objects for the same errors
  const selectedKey = selected ? sameFault(selected) : null
  const x = (t: number): number => ((Math.min(Math.max(t, from), to) - from) / span) * w

  const { lanes, starts } = useMemo(() => {
    const byCode = new Map<string, Lane>()
    const starts: number[] = []
    for (const f of faults) {
      const s = faultSpan(f)
      if (!s) continue
      const active = f.state === 1 && wallToMs(f.endTime) === null
      const end = active ? Math.max(s[0], Math.min(s[1], now)) : s[1]
      const p: Placed = { f, start: s[0], end, active }
      if (p.start > to || p.end < from) continue
      if (p.start >= from) starts.push(p.start)
      const code = f.code || '(no code)'
      const lane = byCode.get(code) ?? { code, desc: f.desc, items: [] }
      lane.items.push(p)
      byCode.set(code, lane)
    }
    const first = (l: Lane): number => Math.min(...l.items.map((p) => p.start))
    const lanes = [...byCode.values()].sort((a, b) => first(a) - first(b))
    for (const l of lanes) l.items.sort((a, b) => a.start - b.start)
    return { lanes, starts }
  }, [faults, from, to, now])

  const ticks = useMemo(() => {
    if (!w) return []
    const step = stepFor(span, Math.floor(w / 90))
    const out: { t: number; label: string; day?: string }[] = []
    let lastDay = ''
    for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
      const day = mmdd(t)
      out.push({
        t,
        label: step >= DAY ? day : hhmm(t),
        day: step < DAY && day !== lastDay ? day : undefined
      })
      lastDay = day
    }
    return out
  }, [from, to, span, w])

  const buckets = useMemo(() => {
    if (!w) return { step: 0, first: from, counts: [] as number[], max: 0 }
    const step = stepFor(span, Math.floor(w / 14))
    const first = Math.floor(from / step) * step
    // dense: a sparse array's holes spread into Math.max as undefined -> NaN
    const counts = new Array<number>(Math.ceil((to - first) / step) + 1).fill(0)
    for (const s of starts) counts[Math.floor((s - first) / step)]++
    return { step, first, counts, max: Math.max(0, ...counts) }
  }, [starts, from, to, span, w])

  const tipAt = (e: React.PointerEvent | React.FocusEvent, t: TipBody): void => {
    const root = rootRef.current?.getBoundingClientRect()
    if (!root) return
    let cx0: number, cy0: number
    if ('clientX' in e) {
      cx0 = e.clientX
      cy0 = e.clientY
    } else {
      const r = (e.target as HTMLElement).getBoundingClientRect()
      cx0 = r.left + r.width / 2
      cy0 = r.bottom
    }
    setTip({ ...t, x: cx0 - root.left, y: cy0 - root.top })
  }

  const onPlotMove = (e: React.PointerEvent): void => {
    const r = plotRef.current?.getBoundingClientRect()
    if (!r) return
    const px = e.clientX - r.left
    setHoverX(px >= 0 && px <= r.width ? px : null)
  }

  const hoverT = hoverX === null || !w ? null : from + (hoverX / w) * span
  const rootW = LABEL_W + w + 16
  const placedCount = lanes.reduce((n, l) => n + l.items.length, 0)

  return (
    <div
      ref={rootRef}
      className="relative select-none pb-2"
      onPointerMove={onPlotMove}
      onPointerLeave={() => {
        setHoverX(null)
        setTip(null)
      }}
    >
      {/* time axis */}
      <div
        className="sticky top-0 z-20 flex bg-white/95 backdrop-blur-md"
        style={{ height: AXIS_H }}
      >
        <div
          className="flex shrink-0 items-end px-4 pb-1 text-[11px] font-medium text-gray-500"
          style={{ width: LABEL_W }}
        >
          {lanes.length} error code{lanes.length === 1 ? '' : 's'}
        </div>
        <div
          ref={plotRef}
          className="relative mr-4 flex-1 border-b border-black/[0.1] tabular-nums"
        >
          {ticks.map((k) => (
            <div
              key={k.t}
              className="absolute bottom-1 -translate-x-1/2 whitespace-nowrap text-center text-[10px] leading-tight text-gray-400"
              style={{ left: x(k.t) }}
            >
              {k.day && <div className="font-medium text-gray-600">{k.day}</div>}
              {k.label}
            </div>
          ))}
          {hoverT !== null && (
            <div
              className="absolute bottom-0.5 z-10 -translate-x-1/2 whitespace-nowrap rounded-md bg-gray-900 px-1.5 py-0.5 text-[10px] font-medium text-white shadow-sm"
              style={{ left: hoverX ?? 0 }}
            >
              {msToWall(hoverT).slice(span > DAY ? 5 : 11, 19)}
            </div>
          )}
        </div>
      </div>

      <div className="relative">
        {/* gridlines, behind the marks */}
        <div
          className="pointer-events-none absolute inset-y-0 right-4"
          style={{ left: LABEL_W }}
          aria-hidden
        >
          {ticks.map((k) => (
            <div
              key={k.t}
              className="absolute inset-y-0 w-px bg-black/[0.045]"
              style={{ left: x(k.t) }}
            />
          ))}
        </div>

        {/* errors started per bucket */}
        <div
          className="relative flex border-b border-black/[0.08] bg-canvas/45"
          style={{ height: DENSITY_H }}
        >
          <div
            className="flex shrink-0 flex-col justify-center px-4 text-[11px] leading-tight"
            style={{ width: LABEL_W }}
          >
            <span className="font-medium text-gray-700">{t('Errors started')}</span>
            {buckets.step > 0 && (
              <span className="text-gray-400">
                {t('per {duration}', { duration: durationText(buckets.step, true) })}
              </span>
            )}
          </div>
          <div className="relative mr-4 flex-1">
            {buckets.counts.map((count, i) => {
              if (!count) return null
              const b0 = buckets.first + i * buckets.step
              const left = x(b0)
              const right = x(b0 + buckets.step)
              const cw = Math.min(24, Math.max(2, right - left - 2))
              const h = Math.max(2, (count / buckets.max) * DENSITY_MAX)
              return (
                <div
                  key={i}
                  className="absolute bottom-0 flex items-end justify-center"
                  style={{ left, width: Math.max(right - left, 6), height: DENSITY_H }}
                  onPointerMove={(e) =>
                    tipAt(e, { kind: 'bucket', from: b0, to: b0 + buckets.step, count })
                  }
                  onPointerLeave={() => setTip(null)}
                >
                  <div
                    className="rounded-t-[3px]"
                    style={{ width: cw, height: h, background: COLOR_DENSITY }}
                  />
                </div>
              )
            })}
            {buckets.max > 0 && (
              <span className="absolute right-0 top-1 text-[10px] text-gray-400 tabular-nums">
                max {buckets.max}
              </span>
            )}
          </div>
        </div>

        {/* one lane per error code */}
        {lanes.map((l) => (
          <div
            key={l.code}
            className="relative flex border-b border-black/[0.045] hover:bg-black/[0.015]"
            style={{ height: LANE_H }}
          >
            <div
              className="flex shrink-0 items-center gap-1.5 px-4 text-[12px]"
              style={{ width: LABEL_W }}
              title={`${l.code}${l.desc ? `\n${l.desc}` : ''}`}
            >
              <span className="truncate font-mono text-gray-800">{l.code}</span>
              <span className="shrink-0 text-[11px] text-gray-400 tabular-nums">
                ×{l.items.length}
              </span>
            </div>
            <div className="relative mr-4 flex-1">
              {l.items.map((p, i) => {
                const x0 = x(p.start)
                const x1 = x(p.end)
                const bw = x1 - x0
                const dot = bw < DOT
                const pad = 4
                const color = p.active ? COLOR_ACTIVE : COLOR_CLEARED
                const isSel = selectedKey !== null && sameFault(p.f) === selectedKey
                return (
                  <button
                    key={i}
                    className="group absolute top-0 focus:outline-none"
                    style={{
                      left: (dot ? x0 - DOT / 2 : x0) - pad,
                      width: (dot ? DOT : bw) + pad * 2,
                      height: LANE_H
                    }}
                    aria-label={t('{code} from {from} to {to}, {state}', {
                      code: p.f.code,
                      from: p.f.startTime ?? '?',
                      to: p.f.endTime ?? t('now'),
                      state: faultStateLabel(p.f.state, t)
                    })}
                    onClick={() => onSelect(p.f)}
                    onPointerMove={(e) => tipAt(e, { kind: 'fault', p })}
                    onPointerLeave={() => setTip(null)}
                    onFocus={(e) => tipAt(e, { kind: 'fault', p })}
                    onBlur={() => setTip(null)}
                  >
                    <span
                      className={cx(
                        'absolute transition-[filter] group-hover:brightness-110 group-focus-visible:brightness-110',
                        dot ? 'rounded-full' : 'rounded-full',
                        !dot && p.start < from && 'rounded-l-none',
                        !dot && p.end > to && 'rounded-r-none',
                        isSel && 'outline-2 outline-offset-2 outline-gray-900'
                      )}
                      style={{
                        left: pad,
                        width: dot ? DOT : bw,
                        top: (LANE_H - (dot ? DOT : BAR_H)) / 2,
                        height: dot ? DOT : BAR_H,
                        background: color,
                        boxShadow: `0 0 0 2px ${SURFACE}`
                      }}
                    />
                  </button>
                )
              })}
            </div>
          </div>
        ))}

        {/* dump collection marker and pointer line, above the marks */}
        <div
          className="pointer-events-none absolute inset-y-0 right-4 z-10"
          style={{ left: LABEL_W }}
          aria-hidden
        >
          {marker && marker.at >= from && marker.at <= to && (
            <div
              className="absolute inset-y-0 w-0.5 bg-brand-500"
              style={{ left: x(marker.at) - 1 }}
            >
              <span className="absolute -top-px left-1.5 whitespace-nowrap rounded-full bg-brand-500 px-1.5 py-[1px] text-[10px] font-medium text-white shadow-xs">
                {marker.label}
              </span>
            </div>
          )}
          {hoverX !== null && (
            <div className="absolute inset-y-0 w-px bg-black/20" style={{ left: hoverX }} />
          )}
        </div>
      </div>

      {placedCount === 0 && (
        <p className="px-4 py-4 text-[13px] text-gray-500">
          {t('No errors with a start time here.')}
        </p>
      )}

      {tip && (
        <Tooltip tip={tip} rootW={rootW} rootH={AXIS_H + DENSITY_H + lanes.length * LANE_H} />
      )}
    </div>
  )
}

function Tooltip({
  tip,
  rootW,
  rootH
}: {
  tip: Tip
  rootW: number
  rootH: number
}): React.JSX.Element {
  const W = 304
  const left = Math.max(4, Math.min(tip.x + 14, rootW - W - 4))
  // near the bottom of the chart, open upwards so the page doesn't have to scroll
  const up = tip.y > 180 && tip.y + 180 > rootH
  return (
    <div
      className={cx(
        'mac-popover pointer-events-none absolute z-30 rounded-[10px] bg-white/95 px-3 py-2.5 text-[12px] backdrop-blur-xl',
        up && '-translate-y-full'
      )}
      style={{ left, top: up ? tip.y - 14 : tip.y + 14, width: W }}
    >
      {tip.kind === 'bucket' ? (
        <>
          <div className="font-semibold text-gray-900 tabular-nums">
            {tp(tip.count, '{n} error started', '{n} errors started')}
          </div>
          <div className="text-gray-500 tabular-nums">
            {msToWall(tip.from).slice(5, 16)} – {msToWall(tip.to).slice(11, 16)}
          </div>
        </>
      ) : (
        <FaultTip p={tip.p} />
      )}
    </div>
  )
}

function FaultTip({ p }: { p: Placed }): React.JSX.Element {
  const { f } = p
  const state = faultStateLabel(f.state, t)
  return (
    <>
      <div className="font-semibold text-gray-900 tabular-nums">
        {when(f.startTime)} → {p.active ? t('still active') : when(f.endTime, f.startTime)}
      </div>
      <div className="text-gray-500 tabular-nums">
        {f.duration || durationText(p.end - p.start)}
        {p.active && ` ${t('so far')}`}
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ background: p.active ? COLOR_ACTIVE : COLOR_CLEARED }}
        />
        <span className="font-mono font-medium text-gray-900">{f.code || t('(no code)')}</span>
        {f.level && (
          <span className="rounded-full bg-black/[0.06] px-1.5 py-[1px] text-[10px] font-medium text-gray-700">
            {/^\d+$/.test(f.level) ? `L${f.level}` : f.level}
          </span>
        )}
        {state && (
          <span className="flex items-center gap-1 text-gray-600">
            {p.active && <AlertTriangle size={11} className="text-red-500" />}
            {state}
          </span>
        )}
      </div>
      {f.desc && <div className="mt-1 text-gray-700">{f.desc}</div>}
      {f.x && f.y && (
        <div className="mt-0.5 text-gray-400">
          {t('at {position}', { position: `${f.x}, ${f.y}` })}
        </div>
      )}
      <div className="mt-1.5 text-[11px] text-gray-400">
        {f.logId !== undefined
          ? t('Click for details and the error log.')
          : t('Click for details.')}
      </div>
    </>
  )
}

/** Legend for the timeline's marks; `marker` names the marked time (e.g. "dump collected"). */
export function TimelineLegend({ marker }: { marker?: string }): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] text-gray-500">
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-4 rounded-full" style={{ background: COLOR_CLEARED }} />
        {t('Error (start → end)')}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-4 rounded-full" style={{ background: COLOR_ACTIVE }} />
        <AlertTriangle size={11} className="text-red-500" />
        {t('Still active')}
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full" style={{ background: COLOR_CLEARED }} />
        {t('Too short for a bar at this zoom')}
      </span>
      {marker && (
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-0.5 rounded-full bg-brand-500" />
          {marker[0].toUpperCase() + marker.slice(1)}
        </span>
      )}
    </div>
  )
}
