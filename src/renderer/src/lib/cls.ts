import type { CSSProperties } from 'react'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

const inputLook =
  'rounded-[7px] border border-black/[0.13] bg-white text-gray-900 shadow-[inset_0_0.5px_1px_rgba(0,0,0,0.04)] placeholder:text-gray-400 transition-[border-color,box-shadow,background-color] hover:border-black/[0.2] focus:border-brand-500 focus:ring-3 focus:ring-brand-500/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500'
/** macOS-style text input / select styling without a width (pair with w-48 etc.). */
export const inputBase = `${inputLook} px-2.5 py-1.5 text-[13px]`
/** The same for a row of small controls (filters), 28 px high. */
export const inputSmall = `${inputLook} h-7 px-2 text-[12px]`
export const inputCls = `w-full ${inputBase}`

/** Recessed macOS toolbar / sidebar search input (lifts to white on focus). */
export const searchInputCls =
  'w-full rounded-[7px] border border-transparent bg-black/[0.05] py-1.5 pl-8 pr-2.5 text-[13px] text-gray-900 placeholder:text-gray-500 transition-[border-color,box-shadow,background-color] hover:bg-black/[0.065] focus:border-brand-500/70 focus:bg-white focus:ring-3 focus:ring-brand-500/20 focus:outline-none'

/** The track of a segmented control; its buttons are segmentCls. */
export const segmentsCls = 'inline-flex items-center rounded-[8px] bg-black/[0.06] p-[2px]'

/** A button on segmentsCls: a white thumb while it is `on`, with its text in `onText`. */
export const segmentCls = (
  on: boolean,
  size: 'sm' | 'md' = 'md',
  onText = 'text-gray-900'
): string =>
  cx(
    'rounded-[6px] font-medium transition-[background-color,color,box-shadow]',
    size === 'sm' ? 'px-2 py-0.5 text-[11.5px]' : 'px-2.5 py-1 text-[12px]',
    on
      ? `bg-white shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)] ${onText}`
      : 'text-gray-600 hover:text-gray-900'
  )

/** A row in a page's list on the left: tinted while what it names is `open` beside it. */
export const rowCls = (open: boolean): string =>
  open
    ? 'bg-brand-500/[0.12] shadow-[inset_0_0_0_0.5px_rgba(245,108,0,0.18)]'
    : 'hover:bg-black/[0.045]'

/** Soft Apple-style tinted pill tag from any hex color. */
export function tagStyle(color: string): CSSProperties {
  return {
    background: `color-mix(in srgb, ${color} 13%, white)`,
    borderColor: `color-mix(in srgb, ${color} 26%, transparent)`,
    color: `color-mix(in srgb, ${color} 68%, black)`
  }
}
