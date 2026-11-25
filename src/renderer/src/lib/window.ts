import { useState } from 'react'
import { wallMsOf } from '../../../shared/vos'

export const HOUR = 3600e3
const MINUTE = 60e3

/** Time-window presets: label, length in ms. */
export const SPANS: [string, number][] = [
  ['1 h', HOUR],
  ['6 h', 6 * HOUR],
  ['24 h', 24 * HOUR],
  ['3 d', 72 * HOUR],
  ['7 d', 168 * HOUR]
]

const nowWall = (): number => wallMsOf(new Date())

/** Whether a window ending at `end` reaches the present (the end time field shows whole minutes). */
const reachesNow = (end: number): boolean => end >= nowWall() - MINUTE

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
