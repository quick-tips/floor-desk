import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { msToWall, wallMsOf, wallToMs } from "../../../shared/vos";
import { Button } from "./ui";
import { cx, inputBase, segmentCls, segmentsCls } from "../lib/cls";
import { SPANS } from "../lib/window";
import { t } from "../lib/i18n";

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
  const found = spans.find(([, s]) => s === span)?.[0]
  const spanLabel = found ? t(found) : ''
  return (
    <>
      <div className={segmentsCls} role="group" aria-label={t('Time span')}>
        {spans.map(([label, s]) => (
          <button
            key={label}
            type="button"
            onClick={() => onSpan(s)}
            className={cx('tabular-nums', segmentCls(span === s, 'sm'))}
          >
            {t(label)}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          className="px-1.5"
          title={t('{span} earlier', { span: spanLabel })}
          aria-label={t('{span} earlier', { span: spanLabel })}
          icon={<ChevronLeft size={14} />}
          onClick={() => onEnd(end - span)}
        />
        <input
          type="datetime-local"
          className={cx(inputBase, 'h-7 py-0.5 text-[12px] tabular-nums')}
          title={t('End of the window')}
          value={msToWall(end).slice(0, 16).replace(' ', 'T')}
          onChange={(e) => {
            const ms = wallToMs(e.target.value)
            if (ms !== null) onEnd(ms)
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          className="px-1.5"
          title={t('{span} later', { span: spanLabel })}
          aria-label={t('{span} later', { span: spanLabel })}
          disabled={end >= now}
          icon={<ChevronRight size={14} />}
          onClick={() => onEnd(end + span)}
        />
        <Button size="sm" variant="secondary" onClick={() => onEnd(wallMsOf(new Date()))}>
          {t('Now')}
        </Button>
        {children}
      </div>
    </>
  )
}
