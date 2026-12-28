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

/** Soft Apple-style tinted pill tag from any hex color. */
export function tagStyle(color: string): CSSProperties {
  return {
    background: `color-mix(in srgb, ${color} 13%, white)`,
    borderColor: `color-mix(in srgb, ${color} 26%, transparent)`,
    color: `color-mix(in srgb, ${color} 68%, black)`
  }
}
