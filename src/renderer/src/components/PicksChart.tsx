import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fmt } from '../lib/picks'

export interface BarSeries {
  label: string
  values: (number | null)[]
  color: string | string[]
  maxBarThickness?: number
  topRadius?: number
}

export interface RefLine {
  label: string
  values: number[]
  color: string
  width?: number
  dash?: [number, number]
  stepped?: boolean
}

export interface ChartTheme {
  text: string
  grid: string
  fontFamily?: string
  fontSize?: number
  yFontSize?: number
  xBold?: boolean
  maxYTicks?: number
}

export interface TooltipLine {
  color?: string
  text: string
}

interface PicksChartProps {
  labels: string[]
  series: BarSeries[]
  stacked?: boolean
  refLine?: RefLine
  suggestedMax?: number
  legend?: boolean
  barTopLabels?: { fontSize: number; color: string; liftForSnow?: boolean }
  snowCaps?: boolean
  theme: ChartTheme
  interactive?: boolean
  ariaLabel: string
  tooltipTitle?: (index: number) => string
  tooltipLines?: (index: number) => TooltipLine[]
  tooltipFooter?: (index: number) => string
}

function niceTicks(maxVal: number, maxTicks = 6): { max: number; ticks: number[] } {
  const safeMax = maxVal > 0 ? maxVal : 10
  const rough = safeMax / Math.max(2, maxTicks - 1)
  const mag = Math.pow(10, Math.floor(Math.log10(rough)))
  const norm = rough / mag
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag
  const top = Math.ceil(safeMax / step) * step
  const ticks: number[] = []
  for (let v = 0; v <= top + step * 0.001; v += step) ticks.push(Math.round(v))
  return { max: top, ticks }
}

function drawRoundedTopBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  if (h <= 0 || w <= 0) return
  const rad = Math.min(r, w / 2, h)
  ctx.beginPath()
  if (rad <= 0.5) {
    ctx.rect(x, y, w, h)
  } else {
    ctx.moveTo(x, y + h)
    ctx.lineTo(x, y + rad)
    ctx.quadraticCurveTo(x, y, x + rad, y)
    ctx.lineTo(x + w - rad, y)
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
    ctx.lineTo(x + w, y + h)
    ctx.closePath()
  }
  ctx.fill()
}

function drawSnowCap(ctx: CanvasRenderingContext2D, cx: number, y: number, w: number): void {
  const x0 = cx - w / 2 - 1
  const h = Math.max(3, Math.min(10, w * 0.16))
  const b = w / 3
  ctx.beginPath()
  ctx.moveTo(x0, y + h * 0.6)
  ctx.quadraticCurveTo(x0, y - h * 0.5, x0 + b * 0.5, y - h * 0.45)
  ctx.quadraticCurveTo(x0 + b, y - h, x0 + b * 1.5, y - h * 0.55)
  ctx.quadraticCurveTo(x0 + b * 2, y - h * 1.1, x0 + b * 2.5, y - h * 0.5)
  ctx.quadraticCurveTo(x0 + w + 2, y - h * 0.5, x0 + w + 2, y + h * 0.6)
  ctx.quadraticCurveTo(x0 + w * 0.75, y + h * 1.1, x0 + w * 0.55, y + h * 0.55)
  ctx.quadraticCurveTo(x0 + w * 0.3, y + h * 1.2, x0, y + h * 0.6)
  ctx.fill()
}

export default function PicksChart({
  labels,
  series,
  stacked = false,
  refLine,
  suggestedMax,
  legend = false,
  barTopLabels,
  snowCaps = false,
  theme,
  interactive = true,
  ariaLabel,
  tooltipTitle,
  tooltipLines,
  tooltipFooter
}: PicksChartProps): React.JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState<{ idx: number; x: number; y: number } | null>(null)
  const geomRef = useRef<{ left: number; right: number; slotW: number; count: number }>({
    left: 0,
    right: 0,
    slotW: 0,
    count: 0
  })

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = (): void => setSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const cv = canvasRef.current
    if (!cv || size.w <= 0 || size.h <= 0) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    cv.width = Math.round(size.w * dpr)
    cv.height = Math.round(size.h * dpr)
    const ctx = cv.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.w, size.h)

    const fontFam =
      theme.fontFamily ??
      '"IBM Plex Sans", "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif'
    const fs = theme.fontSize ?? 11.5
    const yFs = theme.yFontSize ?? fs
    const n = labels.length

    // Max data value across bars and reference line
    let dataMax = suggestedMax ?? 0
    for (let i = 0; i < n; i++) {
      if (stacked) {
        let s = 0
        for (const ds of series) s += ds.values[i] || 0
        if (s > dataMax) dataMax = s
      } else {
        for (const ds of series) {
          const v = ds.values[i] || 0
          if (v > dataMax) dataMax = v
        }
      }
      if (refLine && (refLine.values[i] || 0) > dataMax) dataMax = refLine.values[i] || 0
    }

    const { max: yMax, ticks: yTicks } = niceTicks(dataMax, theme.maxYTicks ?? 6)

    // Measure y-axis labels
    ctx.font = `${yFs}px ${fontFam}`
    let maxYLabelW = 0
    for (const tk of yTicks) {
      const w = ctx.measureText(fmt(tk)).width
      if (w > maxYLabelW) maxYLabelW = w
    }

    const legendH = legend && series.length > 0 ? fs + 16 : 0
    const padLeft = Math.ceil(maxYLabelW + 12)
    const padRight = 8
    const padTop =
      Math.max(8, legendH) + (barTopLabels ? Math.round(barTopLabels.fontSize * 0.35) : 0)
    const padBottom = Math.ceil(fs + 14)

    const plotW = Math.max(10, size.w - padLeft - padRight)
    const plotH = Math.max(10, size.h - padTop - padBottom)
    const yOf = (v: number): number => padTop + plotH - (Math.max(0, v) / yMax) * plotH
    const slotW = n > 0 ? plotW / n : plotW

    geomRef.current = { left: padLeft, right: padLeft + plotW, slotW, count: n }

    // Legend (top-right)
    if (legend && series.length > 0) {
      ctx.font = `500 ${fs}px ${fontFam}`
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      let lx = padLeft + plotW
      const ly = Math.round(fs * 0.6 + 4)
      for (let s = series.length - 1; s >= 0; s--) {
        const ds = series[s]
        const col = Array.isArray(ds.color) ? (ds.color[0] ?? '#4a3aa7') : ds.color
        const tw = ctx.measureText(ds.label).width
        lx -= tw
        ctx.fillStyle = theme.text
        ctx.fillText(ds.label, lx, ly)
        lx -= 16
        ctx.fillStyle = col
        drawRoundedTopBar(ctx, lx, ly - 5, 11, 11, 2.5)
        lx -= 14
      }
    }

    // Horizontal grid lines + Y-axis labels
    ctx.font = `${yFs}px ${fontFam}`
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    for (const tk of yTicks) {
      const y = Math.round(yOf(tk)) + 0.5
      ctx.strokeStyle = theme.grid
      ctx.lineWidth = 1
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.moveTo(padLeft, y)
      ctx.lineTo(padLeft + plotW, y)
      ctx.stroke()

      ctx.fillStyle = theme.text
      ctx.fillText(fmt(tk), padLeft - 8, y)
    }

    // Hover highlight band
    if (interactive && hover && hover.idx >= 0 && hover.idx < n) {
      ctx.fillStyle = 'rgba(128, 134, 150, 0.09)'
      ctx.fillRect(padLeft + hover.idx * slotW, padTop, slotW, plotH)
    }

    // Bars
    const snowTargets: { cx: number; y: number; w: number }[] = []
    const labelTargets: { cx: number; y: number; w: number; val: number }[] = []

    if (n > 0 && series.length > 0) {
      if (stacked) {
        const maxThick = series[0].maxBarThickness ?? 28
        const barW = Math.max(2, Math.min(maxThick, slotW * 0.72))
        for (let i = 0; i < n; i++) {
          let curBase = padTop + plotH
          const bx = padLeft + i * slotW + (slotW - barW) / 2
          for (let s = 0; s < series.length; s++) {
            const ds = series[s]
            const v = ds.values[i]
            if (!v || v <= 0) continue
            const h = (v / yMax) * plotH
            const by = curBase - h
            ctx.fillStyle = Array.isArray(ds.color) ? (ds.color[i] ?? ds.color[0]) : ds.color
            ctx.fillRect(bx, by, barW, h)
            curBase = by
          }
        }
      } else {
        const sc = series.length
        const groupW = slotW * (sc > 1 ? 0.78 : 0.72)
        const gap = sc > 1 ? Math.min(3, groupW * 0.08) : 0
        const maxThick = series[0].maxBarThickness ?? (sc > 1 ? 16 : 34)
        const barW = Math.max(1.5, Math.min(maxThick, (groupW - gap * (sc - 1)) / sc))
        const totalGroupW = barW * sc + gap * (sc - 1)

        for (let i = 0; i < n; i++) {
          const gStart = padLeft + i * slotW + (slotW - totalGroupW) / 2
          for (let s = 0; s < sc; s++) {
            const ds = series[s]
            const v = ds.values[i]
            if (v === null || v === undefined || v <= 0) continue
            const col = Array.isArray(ds.color) ? (ds.color[i] ?? ds.color[0]) : ds.color
            if (col === 'transparent') continue
            const h = (v / yMax) * plotH
            const bx = gStart + s * (barW + gap)
            const by = padTop + plotH - h
            ctx.fillStyle = col
            drawRoundedTopBar(ctx, bx, by, barW, h, ds.topRadius ?? 3)
            if (s === 0) {
              snowTargets.push({ cx: bx + barW / 2, y: by, w: barW })
              labelTargets.push({ cx: bx + barW / 2, y: by, w: barW, val: v })
            }
          }
        }
      }
    }

    // Reference line (average or hour target, drawn above bars like order: 1 in Chart.js)
    if (refLine && n > 0) {
      ctx.save()
      ctx.strokeStyle = refLine.color
      ctx.lineWidth = refLine.width ?? 1.5
      ctx.setLineDash(refLine.dash ?? [5, 4])
      ctx.beginPath()
      if (refLine.stepped) {
        for (let i = 0; i < n; i++) {
          const y = yOf(refLine.values[i] || 0)
          const x0 = padLeft + i * slotW
          const x1 = x0 + slotW
          if (i === 0) ctx.moveTo(x0, y)
          else ctx.lineTo(x0, y)
          ctx.lineTo(x1, y)
        }
      } else if (n === 1) {
        const y = yOf(refLine.values[0] || 0)
        ctx.moveTo(padLeft, y)
        ctx.lineTo(padLeft + plotW, y)
      } else {
        for (let i = 0; i < n; i++) {
          const cx = padLeft + (i + 0.5) * slotW
          const y = yOf(refLine.values[i] || 0)
          if (i === 0) ctx.moveTo(cx, y)
          else ctx.lineTo(cx, y)
        }
      }
      ctx.stroke()
      ctx.restore()
    }

    // Christmas snow caps on top of bars
    if (snowCaps && snowTargets.length > 0) {
      ctx.save()
      ctx.fillStyle = '#f4f8ff'
      ctx.shadowColor = 'rgba(255,255,255,0.35)'
      ctx.shadowBlur = 4
      for (const st of snowTargets) drawSnowCap(ctx, st.cx, st.y, st.w)
      ctx.restore()
    }

    // Big TV numbers above every bar
    if (barTopLabels && labelTargets.length > 0) {
      ctx.save()
      ctx.font = `700 ${barTopLabels.fontSize}px "Bahnschrift", "Barlow Condensed", "Arial Narrow", "Roboto Condensed", sans-serif`
      ctx.fillStyle = barTopLabels.color
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      const lift = barTopLabels.liftForSnow ? 1 : 0
      for (const lt of labelTargets) {
        const offset = barTopLabels.fontSize * 0.22 + lift * Math.min(10, lt.w * 0.16)
        ctx.fillText(fmt(lt.val), lt.cx, lt.y - offset)
      }
      ctx.restore()
    }

    // X-axis labels (auto-skip so labels never collide)
    if (n > 0) {
      ctx.font = `${theme.xBold ? '600 ' : ''}${fs}px ${fontFam}`
      ctx.fillStyle = theme.text
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      let maxLblW = 0
      for (const lbl of labels) {
        const w = ctx.measureText(lbl).width
        if (w > maxLblW) maxLblW = w
      }
      const stride = Math.max(1, Math.ceil((maxLblW + 10) / slotW))
      const ty = padTop + plotH + 7
      for (let i = 0; i < n; i += stride) {
        const cx = padLeft + (i + 0.5) * slotW
        if (cx - maxLblW / 2 < padLeft - 6 || cx + maxLblW / 2 > padLeft + plotW + 6) {
          if (i !== 0 && i !== n - 1) continue
        }
        ctx.fillText(labels[i], cx, ty)
      }
    }
  }, [
    size,
    labels,
    series,
    stacked,
    refLine,
    suggestedMax,
    legend,
    barTopLabels,
    snowCaps,
    theme,
    interactive,
    hover
  ])

  const onMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!interactive) return
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const { left, right, slotW, count } = geomRef.current
    if (count <= 0 || slotW <= 0 || x < left || x > right) {
      setHover(null)
      return
    }
    const idx = Math.min(count - 1, Math.max(0, Math.floor((x - left) / slotW)))
    setHover({ idx, x, y })
  }

  const tipIdx = hover?.idx ?? -1
  const showTip = interactive && hover !== null && tipIdx >= 0 && tipIdx < labels.length
  const title = showTip ? (tooltipTitle ? tooltipTitle(tipIdx) : labels[tipIdx]) : ''
  const lines = showTip
    ? tooltipLines
      ? tooltipLines(tipIdx)
      : series.map((ds) => ({
          color: Array.isArray(ds.color) ? (ds.color[tipIdx] ?? ds.color[0]) : ds.color,
          text: `${ds.label}: ${fmt(ds.values[tipIdx] || 0)}`
        }))
    : []
  const footer = showTip && tooltipFooter ? tooltipFooter(tipIdx) : ''

  return (
    <div
      ref={wrapRef}
      className="qp-chart-wrap"
      onPointerMove={onMove}
      onPointerLeave={() => setHover(null)}
    >
      <canvas ref={canvasRef} role="img" aria-label={ariaLabel} />
      {showTip && hover && lines.length > 0 && (
        <div
          className="qp-tooltip"
          style={{
            left: hover.x > size.w * 0.62 ? undefined : Math.min(size.w - 16, hover.x + 14),
            right: hover.x > size.w * 0.62 ? Math.max(8, size.w - hover.x + 14) : undefined,
            top: Math.max(8, Math.min(size.h - 68, hover.y - 18))
          }}
        >
          {title && <div className="qp-tip-title">{title}</div>}
          {lines.map((ln, idx) => (
            <div key={idx} className="qp-tip-line">
              {ln.color && ln.color !== 'transparent' && (
                <span className="qp-tip-sw" style={{ background: ln.color }} />
              )}
              <span>{ln.text}</span>
            </div>
          ))}
          {footer && <div className="qp-tip-foot">{footer}</div>}
        </div>
      )}
    </div>
  )
}
