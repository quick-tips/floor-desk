export const HOUR = 3600e3

/** Time-window presets: label, length in ms. */
export const SPANS: [string, number][] = [
  ['1 h', HOUR],
  ['6 h', 6 * HOUR],
  ['24 h', 24 * HOUR],
  ['3 d', 72 * HOUR],
  ['7 d', 168 * HOUR]
]
