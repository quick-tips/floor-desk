import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import type { MapIndex } from "../../../shared/errorMap";
import type { Bounds } from "../../../shared/pathMap";
import {
  drawErrorMap,
  type DrawnSpot,
  inDrawOrder,
  type OpenSpot,
  roadsOf,
  type Scene,
  type Size,
  type SpotMark,
  toFloor,
  toScreen
} from "../lib/drawErrorMap";
import type { MapView } from "../lib/errorMapStore";
import type { SpotScale } from "../lib/spotScale";
import { cx } from "../lib/cls";
import { t } from "../lib/i18n";

/** px kept free around the floor when all of it is on screen: what lies over the map goes there. */
const MARGIN = { side: 48, top: 56, bottom: 78 }
/** A place this close to the map's edge (px) is not well in sight. */
const EDGE = 40
/** The closest view: 1 m is 300 px. */
const MAX_SCALE = 0.3
/** Close enough to a spot to tell its points apart: 1 m is 90 px. */
const CLOSE_UP = 0.09
/** The pointer is on a mark this far from its middle (px), however small it is drawn. */
const REACH = 12

/** Where the tooltip points: a spot, or a point of the floor map. */
type Target = { spot: string } | { point: number }

function wholeFloor(b: Bounds, { w, h }: Size): MapView {
  const scale = Math.min(
    Math.max(w - 2 * MARGIN.side, 50) / Math.max(b.maxX - b.minX, 1000),
    Math.max(h - MARGIN.top - MARGIN.bottom, 50) / Math.max(b.maxY - b.minY, 1000),
    MAX_SCALE
  )
  const down = (MARGIN.top - MARGIN.bottom) / 2 / scale
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 + down, scale }
}

/** Whether a view shows any of the floor. */
function showsAny(v: MapView, { w, h }: Size, b: Bounds): boolean {
  const dx = w / 2 / v.scale
  const dy = h / 2 / v.scale
  return v.x + dx > b.minX && v.x - dx < b.maxX && v.y + dy > b.minY && v.y - dy < b.maxY
}

/**
 * The floor with the spots on it. Drag to move it, scroll to zoom (or the buttons, or + − 0 and the
 * arrow keys); a click on a spot opens it and a click beside one closes it. `children` lie over it.
 */
export default function ErrorMapCanvas({
  index,
  bounds,
  marks,
  scale,
  selected,
  hovered,
  open,
  focus,
  dim,
  label,
  initialView,
  onView,
  onSelect,
  onHover,
  spotTip,
  pointTip,
  children
}: {
  /** The floor map; null without one. */
  index: MapIndex | null
  /** The part of the floor "the whole floor" is (mm). */
  bounds: Bounds
  /** The spots, the worst first. */
  marks: SpotMark[]
  scale: SpotScale
  selected: string | null
  /** The spot to highlight (the pointer is on it here or in the list). */
  hovered: string | null
  open: OpenSpot | null
  /** A place to bring on screen, `close` to zoom in on it. Goes there once for each new object. */
  focus: { x: number; y: number; close: boolean } | null
  /** The errors shown are being replaced. */
  dim: boolean
  /** What screen readers are told the map shows. */
  label: string
  /** The view to start with; undefined: the whole floor. */
  initialView: MapView | undefined
  /** The view changed by hand; undefined: back to the whole floor. */
  onView: (v: MapView | undefined) => void
  onSelect: (key: string | null) => void
  onHover: (key: string | null) => void
  spotTip: (key: string) => ReactNode
  pointTip: (point: number) => ReactNode
  children?: ReactNode
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  /** The canvas in CSS px (w, h), which everything is placed by, and in device px (its bitmap). */
  const size = useRef({ w: 0, h: 0, pw: 0, ph: 0 })
  /** Undefined while the whole floor is shown, which then follows the canvas' size. */
  const view = useRef(initialView)
  const drag = useRef<{ x: number; y: number; from: MapView; moved: boolean } | null>(null)
  const frames = useRef({ draw: 0, fly: 0 })
  const [grabbing, setGrabbing] = useState(false)
  const [tip, setTip] = useState<{ target: Target; x: number; y: number; r: number } | null>(null)

  const map = index?.map ?? null
  const roads = useMemo(() => map && roadsOf(map), [map])
  const scene = useMemo(
    (): Scene => ({ map, roads, marks, scale, selected, hovered, open }),
    [map, roads, marks, scale, selected, hovered, open]
  )

  /** What to draw, for what runs between renders: frames, the wheel, the glide to a place. */
  const latest = useRef({ scene, bounds })

  const viewNow = useCallback(
    (): MapView => view.current ?? wholeFloor(latest.current.bounds, size.current),
    []
  )

  const draw = useCallback(() => {
    cancelAnimationFrame(frames.current.draw)
    frames.current.draw = requestAnimationFrame(() => {
      const c = canvas.current
      const ctx = c?.getContext('2d')
      const { w, h, pw, ph } = size.current
      if (!c || !ctx || !w || !h) return
      if (c.width !== pw) c.width = pw
      if (c.height !== ph) c.height = ph
      drawErrorMap(ctx, size.current, pw / w, viewNow(), latest.current.scene)
    })
  }, [viewNow])

  useEffect(() => {
    latest.current = { scene, bounds }
    draw()
  }, [scene, bounds, draw])

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    // the observer also reports the size it starts with, and a move to a screen of another density
    const ro = new ResizeObserver(([entry]) => {
      const css = entry.contentBoxSize[0]
      const device = entry.devicePixelContentBoxSize[0]
      size.current = {
        w: css.inlineSize,
        h: css.blockSize,
        pw: device.inlineSize,
        ph: device.blockSize
      }
      draw()
    })
    ro.observe(el, { box: 'device-pixel-content-box' })
    return () => ro.disconnect()
  }, [draw])

  useEffect(() => {
    const f = frames.current
    return () => {
      cancelAnimationFrame(f.draw)
      cancelAnimationFrame(f.fly)
    }
  }, [])

  const show = useCallback(
    (v: MapView | undefined) => {
      cancelAnimationFrame(frames.current.fly)
      view.current = v
      onView(v)
      setTip(null)
      draw()
    },
    [draw, onView]
  )

  /** Zooms by `factor`, keeping what is at a place on the canvas (px) where it is. */
  const zoom = useCallback(
    (factor: number, px = size.current.w / 2, py = size.current.h / 2) => {
      const v = viewNow()
      const least = Math.min(wholeFloor(latest.current.bounds, size.current).scale / 2, MAX_SCALE)
      const next = Math.min(MAX_SCALE, Math.max(least, v.scale * factor))
      const [x, y] = toFloor(v, size.current, px, py)
      const { w, h } = size.current
      show({ x: x - (px - w / 2) / next, y: y + (py - h / 2) / next, scale: next })
    },
    [show, viewNow]
  )

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      const by = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 33 : e.deltaY
      // a pinch on a touchpad comes as small steps with Ctrl held
      const step = Math.max(-1, Math.min(1, by * (e.ctrlKey ? 0.01 : 0.0025)))
      zoom(Math.exp(-step), e.clientX - r.left, e.clientY - r.top)
    }
    // not passive: the page behind must not scroll or zoom
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoom])

  // another floor's map can lie somewhere else entirely: then start from the whole of it
  useEffect(() => {
    const v = view.current
    if (v && size.current.w && !showsAny(v, size.current, bounds)) show(undefined)
  }, [bounds, show])

  // brings a place asked for on screen, gliding there so one doesn't lose one's bearings
  const shownFocus = useRef(focus)
  useEffect(() => {
    if (!focus || focus === shownFocus.current) return
    shownFocus.current = focus
    const from = viewNow()
    const [px, py] = toScreen(from, size.current, focus.x, focus.y)
    const { w, h } = size.current
    const inSight = px > EDGE && py > EDGE && px < w - EDGE && py < h - EDGE
    if (inSight && !focus.close) return
    const to = {
      x: focus.x,
      y: focus.y,
      scale: focus.close ? Math.max(from.scale, CLOSE_UP) : from.scale
    }
    const quick = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const began = performance.now()
    const step = (): void => {
      const at = quick ? 1 : Math.min(1, (performance.now() - began) / 260)
      const ease = 1 - (1 - at) ** 3
      show({
        x: from.x + (to.x - from.x) * ease,
        y: from.y + (to.y - from.y) * ease,
        scale: from.scale * (to.scale / from.scale) ** ease
      })
      if (at < 1) frames.current.fly = requestAnimationFrame(step)
    }
    step()
  }, [focus, show, viewNow])

  /** The spot at a place on the canvas: the topmost there, else the nearest within REACH. */
  const spotAt = (px: number, py: number): DrawnSpot | null => {
    let near: DrawnSpot | null = null
    let nearest = REACH
    // not raised by the pointer itself: what is under it depends on the place alone
    for (const m of inDrawOrder(marks, viewNow(), size.current, scale, [selected]).reverse()) {
      const d = Math.hypot(px - m.x, py - m.y)
      if (d <= m.r) return m
      if (d < nearest) {
        nearest = d
        near = m
      }
    }
    return near
  }

  const hover = (px: number, py: number): void => {
    const v = viewNow()
    const spot = spotAt(px, py)
    if (spot) {
      setTip({ target: { spot: spot.key }, x: spot.x, y: spot.y, r: spot.r })
      onHover(spot.key)
      return
    }
    onHover(null)
    const near = index?.point(...toFloor(v, size.current, px, py))
    if (!index || !near || near.mm * v.scale > REACH) return setTip(null)
    const p = index.map.points[near.point]
    const [x, y] = toScreen(v, size.current, p.x, p.y)
    setTip({ target: { point: near.point }, x, y, r: 6 })
  }

  const placeOf = (e: React.PointerEvent | React.MouseEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const v = viewNow()
    const step = 80 / v.scale
    const move = (x: number, y: number): void => show({ ...v, x: v.x + x, y: v.y + y })
    const act: Record<string, () => void> = {
      '+': () => zoom(1.5),
      '=': () => zoom(1.5),
      '-': () => zoom(1 / 1.5),
      '0': () => show(undefined),
      ArrowLeft: () => move(-step, 0),
      ArrowRight: () => move(step, 0),
      ArrowUp: () => move(0, step),
      ArrowDown: () => move(0, -step),
      Escape: () => onSelect(null)
    }
    if (!act[e.key]) return
    e.preventDefault()
    act[e.key]()
  }

  const tipText =
    tip && !grabbing
      ? 'spot' in tip.target
        ? spotTip(tip.target.spot)
        : pointTip(tip.target.point)
      : null

  const button =
    'flex h-7 w-7 items-center justify-center text-gray-600 transition-colors hover:bg-black/[0.05] hover:text-gray-900'

  return (
    <div ref={box} className="relative h-full w-full overflow-hidden bg-white">
      <canvas
        ref={canvas}
        role="img"
        aria-label={label}
        tabIndex={0}
        className={cx(
          'absolute inset-0 h-full w-full touch-none transition-opacity outline-none focus-visible:shadow-[inset_0_0_0_2px_rgba(245,108,0,0.45)]',
          grabbing ? 'cursor-grabbing' : hovered ? 'cursor-pointer' : 'cursor-grab',
          dim && 'opacity-55'
        )}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, from: viewNow(), moved: false }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return hover(...placeOf(e))
          const [dx, dy] = [e.clientX - d.x, e.clientY - d.y]
          if (!d.moved && Math.hypot(dx, dy) < 4) return
          if (!d.moved) setGrabbing(true)
          d.moved = true
          const { x, y, scale: s } = d.from
          show({ x: x - dx / s, y: y + dy / s, scale: s })
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = null
          setGrabbing(false)
          if (d && !d.moved) onSelect(spotAt(...placeOf(e))?.key ?? null)
        }}
        onPointerCancel={() => {
          drag.current = null
          setGrabbing(false)
        }}
        onPointerLeave={() => {
          setTip(null)
          onHover(null)
        }}
        onDoubleClick={(e) => zoom(2, ...placeOf(e))}
      />

      <div className="absolute right-3 top-3 flex flex-col divide-y divide-black/[0.08] overflow-hidden rounded-[8px] border border-black/[0.1] bg-white/95 shadow-[0_1px_3px_rgba(0,0,0,0.08)]">
        <button type="button" className={button} title={t('Zoom in')} onClick={() => zoom(1.5)}>
          <Plus size={14} />
        </button>
        <button
          type="button"
          className={button}
          title={t('Zoom out')}
          onClick={() => zoom(1 / 1.5)}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          className={button}
          title={t('Show the whole floor')}
          onClick={() => show(undefined)}
        >
          <Maximize size={13} />
        </button>
      </div>

      {children}

      {tip && tipText && (
        <Tip x={tip.x} y={tip.y} r={tip.r} box={box}>
          {tipText}
        </Tip>
      )}
    </div>
  )
}

/** A tooltip over the mark at x,y (px, radius r), or under it near the top edge. */
function Tip({
  x,
  y,
  r,
  box,
  children
}: {
  x: number
  y: number
  r: number
  box: React.RefObject<HTMLDivElement | null>
  children: ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    const w = box.current?.clientWidth
    if (!el || !w) return
    // measured once it is there: kept inside the map, above the mark if there is room
    const left = Math.min(Math.max(x - el.offsetWidth / 2, 8), Math.max(8, w - el.offsetWidth - 8))
    const above = y - r - 8 - el.offsetHeight
    el.style.left = `${left}px`
    el.style.top = `${above >= 8 ? above : y + r + 8}px`
    el.style.visibility = 'visible'
  })
  return (
    <div
      ref={ref}
      role="tooltip"
      style={{ visibility: 'hidden' }}
      className="mac-popover pointer-events-none absolute z-10 w-max max-w-72 rounded-[9px] bg-white/[0.97] px-3 py-2 text-[12px] text-gray-800"
    >
      {children}
    </div>
  )
}
