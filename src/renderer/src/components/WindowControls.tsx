import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { msToWall, wallMsOf, wallToMs } from "../../../shared/vos";
import { Button } from "./ui";
import { cx, inputBase } from "../lib/cls";
import { SPANS } from "../lib/window";

/**
 * A time window as a span ending at `end` (wall-clock ms, see wallToMs): span presets, ◀ ▶ to move
 * it by its own length, the end time, and Now. `children` go after Now (e.g. "Dump time").
 */
export function WindowControls({
  span,
  end,
  now,
  spans = SPANS,
  onSpan,
  onEnd,
  children
}: {
  span: number
  end: number
  now: number
  spans?: [string, number][]
  onSpan: (span: number) => void
  onEnd: (end: number) => void
  children?: ReactNode
}): React.JSX.Element {
  const spanLabel = spans.find(([, s]) => s === span)?.[0] ?? ''
  return (
    <>
      <div className="flex rounded-md border border-slate-700 p-0.5" role="group">
        {spans.map(([label, s]) => (
          <button
            key={label}
            onClick={() => onSpan(s)}
            className={cx(
              'rounded px-2 py-0.5 text-xs tabular-nums',
              span === s ? 'bg-sky-900 text-sky-100' : 'text-slate-400 hover:text-slate-200'
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          title={`${spanLabel} earlier`}
          aria-label={`${spanLabel} earlier`}
          icon={<ChevronLeft size={14} />}
          onClick={() => onEnd(end - span)}
        />
        <input
          type="datetime-local"
          className={cx(inputBase, 'py-1 text-xs [color-scheme:dark]')}
          title="End of the window"
          value={msToWall(end).slice(0, 16).replace(' ', 'T')}
          onChange={(e) => {
            const t = wallToMs(e.target.value)
            if (t !== null) onEnd(t)
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          title={`${spanLabel} later`}
          aria-label={`${spanLabel} later`}
          disabled={end >= now}
          icon={<ChevronRight size={14} />}
          onClick={() => onEnd(end + span)}
        />
        <Button size="sm" variant="ghost" onClick={() => onEnd(wallMsOf(new Date()))}>
          Now
        </Button>
        {children}
      </div>
    </>
  )
}
