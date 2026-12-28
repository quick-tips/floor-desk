import { useState } from 'react'
import { wallMsOf } from '../../../shared/vos'
import { tl } from './i18n'

export const HOUR = 3600e3
const MINUTE = 60e3

/** Time-window presets: label (shown with t()), length in ms. */
export const SPANS: [string, number][] = [
  [tl('1 h'), HOUR],
  [tl('6 h'), 6 * HOUR],
  [tl('24 h'), 24 * HOUR],
  [tl('3 d'), 72 * HOUR],
  [tl('7 d'), 168 * HOUR]
]

/** For pages that look further back. */
export const LONG_SPANS: [string, number][] = [
  ...SPANS.slice(2),
  [tl('14 d'), 14 * 24 * HOUR],
  [tl('30 d'), 30 * 24 * HOUR],
  [tl('90 d'), 90 * 24 * HOUR]
]

const nowWall = (): number => wallMsOf(new Date())

/** Whether a window ending at `end` reaches the present (the end time field shows whole minutes). */
export const reachesNow = (end: number): boolean => end >= nowWall() - MINUTE

/**
 * The end of a time window (wall-clock ms, see wallMsOf). Set to the present or later, the window is
 * live: catchUp() moves its end on to the present. Set into the past, it stays where it is.
 */
export function useWindowEnd(initial: () => number): {
  end: number
  live: boolean
  setEnd: (end: number) => void
  catchUp: () => void
} {
  const [w, setW] = useState(() => {
    const end = initial()
    return { end, live: reachesNow(end) }
  })
  return {
    ...w,
    setEnd: (end) => setW({ end, live: reachesNow(end) }),
    catchUp: () => setW((s) => (s.live ? { ...s, end: Math.max(s.end, nowWall()) } : s))
  }
}
