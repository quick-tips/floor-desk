import { dateLocale, t } from "./i18n";

/** Electron prefixes errors thrown in the main process; the user needs only the message. */
export const ipcError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

export function formatCollected(iso?: string): string {
  return iso ? iso.replace('T', ' ') : '—'
}

export function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return t('just now')
  if (s < 3600) return t('{n} min ago', { n: Math.floor(s / 60) })
  if (s < 86400) return t('{n} h ago', { n: Math.floor(s / 3600) })
  if (s < 86400 * 7) return t('{n} d ago', { n: Math.floor(s / 86400) })
  return new Date(iso).toLocaleDateString(dateLocale())
}

/** "Dec 12, 2026" */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(dateLocale(), { dateStyle: 'medium' })
}

/** "Dec 12, 2026, 3:40 PM" */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' })
}

/** What a datetime-local input holds, as "YYYY-MM-DD HH:mm:ss"; '' while it is empty. */
export function wallOfInput(value: string): string {
  const wall = value.replace('T', ' ')
  return wall.length === 16 ? `${wall}:00` : wall.slice(0, 19)
}

/** An error's level as VOS shows it: "L3", or the word it is. */
export const levelLabel = (level: string): string => (/^\d+$/.test(level) ? `L${level}` : level)

export function formatDuration(ms: number): string {
  if (!ms) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return t('{s}s', { s })
  const m = Math.floor(s / 60)
  return m < 60
    ? t('{m}m {s}s', { m, s: s % 60 })
    : t('{h}h {m}m', { h: Math.floor(m / 60), m: m % 60 })
}

export function formatCost(usd: number): string {
  if (!usd) return '$0'
  return usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`
}

/** A token count, short: 97, 8.9K, 240K, 7.6M. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}K`
  return `${(n / 1_000_000).toFixed(1)}M`
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** "5:10 PM" today, "Thu 4:00 PM" within the week, "Nov 30" after that. */
export function resetLabel(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const now = new Date()
  if (at.toDateString() === now.toDateString()) {
    return at.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' })
  }
  if (at.getTime() - now.getTime() < 6 * 86_400_000) {
    return at.toLocaleString(dateLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  }
  return at.toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric' })
}
