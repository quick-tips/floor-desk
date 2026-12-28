import { useRef, useState } from "react";
import { cx } from "../lib/cls";
import { t } from "../lib/i18n";

/** A pane's width: what it starts at, and how narrow and how wide a drag can make it. */
export type PaneSize = { def: number; min: number; max: number }

/** Room a drag always leaves to the rest of the pane's row (the page or detail beside it). */
const KEEP_FREE = 400
/** How far one arrow key press moves the edge. */
const STEP = 16

const storeKey = (id: string): string => `pane-width:${id}`
const clamp = (w: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, w))

function storedWidth(id: string, size: PaneSize): number {
  const w = Number(localStorage.getItem(storeKey(id)))
  return w > 0 ? clamp(Math.round(w), size.min, size.max) : size.def
}

/**
 * The width of a side pane the user can drag wider or narrower by one edge: `edge` is the side
 * the handle is on (right for a pane at the left of its row, left for one at the right). Put
 * `width` in the pane's style, make the pane `relative`, and render `handle` as its last child.
 * The width is kept between visits; a double-click on the handle puts the default back.
 */
export function usePaneWidth(
  id: string,
  size: PaneSize,
  edge: 'left' | 'right' = 'right'
): { width: number; handle: React.JSX.Element } {
  const [width, setWidth] = useState(() => storedWidth(id, size))
  const drag = useRef<{ x: number; start: number; hi: number; w: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const sign = edge === 'right' ? 1 : -1

  /**
   * The widest the pane can go now: its max, but leaving KEEP_FREE to the rest of its row (and
   * never less than it is already, in a window too narrow for that).
   */
  const widest = (pane: HTMLElement): number => {
    const w = pane.getBoundingClientRect().width
    const row = pane.parentElement?.getBoundingClientRect().width ?? w + KEEP_FREE
    return clamp(row - KEEP_FREE, Math.min(w, size.max), size.max)
  }

  const commit = (w: number): void => {
    setWidth(w)
    if (w === size.def) localStorage.removeItem(storeKey(id))
    else localStorage.setItem(storeKey(id), String(w))
  }

  const end = (): void => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setDragging(false)
    document.documentElement.classList.remove('pane-resizing')
    commit(d.w)
  }

  const handle = (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('Drag to resize, double-click to reset')}
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      aria-valuenow={width}
      tabIndex={0}
      className={cx(
        'app-no-drag group absolute inset-y-0 z-20 w-2 cursor-col-resize outline-none',
        edge === 'right' ? '-right-1' : '-left-1'
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const pane = e.currentTarget.parentElement
        if (!pane) return
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        const start = pane.getBoundingClientRect().width
        drag.current = { x: e.clientX, start, hi: widest(pane), w: Math.round(start) }
        setDragging(true)
        // the column cursor everywhere, and no text selected, while the edge moves
        document.documentElement.classList.add('pane-resizing')
      }}
      onPointerMove={(e) => {
        const d = drag.current
        const pane = e.currentTarget.parentElement
        if (!d || !pane) return
        // straight onto the element: the pane's contents are not drawn again on every move
        d.w = Math.round(clamp(d.start + (e.clientX - d.x) * sign, size.min, d.hi))
        pane.style.width = `${d.w}px`
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={(e) => {
        const pane = e.currentTarget.parentElement
        if (pane) pane.style.width = `${size.def}px`
        commit(size.def)
      }}
      onKeyDown={(e) => {
        const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
        const pane = e.currentTarget.parentElement
        if (!dir || !pane) return
        e.preventDefault()
        commit(clamp(width + dir * sign * STEP, size.min, widest(pane)))
      }}
    >
      {/* the line that lights up on the edge: after a moment's hover, at once while dragging */}
      <div
        className={cx(
          'pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-brand-500/70 transition-opacity',
          dragging
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 group-hover:delay-200 group-focus-visible:opacity-100'
        )}
      />
    </div>
  )

  return { width, handle }
}
