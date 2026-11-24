import type { CSSProperties } from 'react'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

/** Input styling without a width (pair with w-48 etc.). */
export const inputBase =
  'rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-800 placeholder:text-gray-400 hover:border-brand-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 focus:outline-none'
export const inputCls = `w-full ${inputBase}`

/** Ant Design-style tag colors from any hex: a pale fill, a light border and darkened text. */
export function tagStyle(color: string): CSSProperties {
  return {
    background: `color-mix(in srgb, ${color} 10%, white)`,
    borderColor: `color-mix(in srgb, ${color} 40%, white)`,
    color: `color-mix(in srgb, ${color} 70%, black)`
  }
}
