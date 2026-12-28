import { useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { cx, inputSmall, searchInputCls } from "../lib/cls";
import { usePopover } from "../lib/usePopover";
import { t } from "../lib/i18n";

/** An error code to filter by, and how many errors have it. */
export interface CodeCount {
  code: string
  desc: string
  count: number
}

/** Of the list (px), and the room it keeps to the window's edge. */
const WIDTH = 380
const EDGE = 12

/**
 * Picks error codes, several at once, from a list with a count for each: `codes` holds every code
 * there is to pick, the most frequent first. None picked = all.
 */
export default function CodeFilter({
  codes,
  picked,
  onPick
}: {
  codes: CodeCount[]
  picked: string[]
  onPick: (codes: string[]) => void
}): React.JSX.Element {
  const { root, open, setOpen } = usePopover<HTMLDivElement>()
  const [text, setText] = useState('')
  /** Where the list starts, from the button's left edge: further left near the window's right edge. */
  const [left, setLeft] = useState(0)

  const q = text.trim().toLowerCase()
  // a picked code stays in the list when the other filters leave no error with it
  const gone = picked.filter((p) => !codes.some((c) => c.code === p))
  const rows = [...gone.map((code) => ({ code, desc: '', count: 0 })), ...codes].filter(
    (c) => !q || c.code.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q)
  )
  const toggle = (code: string): void =>
    onPick(picked.includes(code) ? picked.filter((c) => c !== code) : [...picked, code])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        title={t('Error codes')}
        onClick={(e) => {
          const at = e.currentTarget.getBoundingClientRect().left
          setLeft(Math.min(0, window.innerWidth - EDGE - WIDTH - at))
          setText('')
          setOpen(!open)
        }}
        className={cx(
          inputSmall,
          'flex max-w-52 items-center gap-1.5',
          picked.length > 0 && 'border-brand-500/50 text-brand-700'
        )}
      >
        <span className="truncate">
          {picked.length === 0
            ? t('All error codes')
            : picked.length === 1
              ? picked[0] || t('(no code)')
              : t('{n} error codes', { n: picked.length })}
        </span>
        <ChevronDown size={12} className="shrink-0 text-gray-500" />
      </button>

      {open && (
        <div
          style={{ left, width: WIDTH }}
          className="mac-popover absolute top-full z-40 mt-1.5 flex max-h-[min(440px,60vh)] flex-col overflow-hidden rounded-[10px] bg-white/[0.98] backdrop-blur-2xl"
        >
          <div className="flex items-center gap-2 border-b border-black/[0.07] p-2">
            <div className="relative min-w-0 flex-1">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 top-2 text-gray-400"
              />
              <input
                autoFocus
                className={cx(searchInputCls, 'h-7 py-0.5 text-[12px]')}
                placeholder={t('Code or description')}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
            <button
              type="button"
              disabled={!picked.length}
              onClick={() => onPick([])}
              className="shrink-0 rounded-[6px] px-2 py-1 text-[12px] font-medium text-brand-600 transition-colors hover:bg-brand-500/[0.09] disabled:pointer-events-none disabled:text-gray-400"
            >
              {t('All codes')}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {rows.length === 0 && (
              <p className="px-2.5 py-3 text-[12px] text-gray-500">
                {q ? t('No error code matches.') : t('No errors in this window.')}
              </p>
            )}
            {rows.map((c) => (
              <label
                key={c.code}
                className="flex cursor-pointer items-center gap-2 rounded-[6px] px-2 py-1.5 text-[12px] hover:bg-black/[0.05]"
              >
                <input
                  type="checkbox"
                  className="shrink-0"
                  checked={picked.includes(c.code)}
                  onChange={() => toggle(c.code)}
                />
                <span className="shrink-0 font-mono text-gray-900">{c.code || t('(no code)')}</span>
                <span className="min-w-0 flex-1 truncate text-gray-500" title={c.desc}>
                  {c.desc}
                </span>
                <span className="shrink-0 text-gray-600 tabular-nums">{c.count}</span>
              </label>
            ))}
          </div>
          <p className="border-t border-black/[0.07] px-3 py-2 text-[11px] leading-snug text-gray-500">
            {t('An error counts for its own code and for those VOS grouped under it.')}
          </p>
        </div>
      )}
    </div>
  )
}
