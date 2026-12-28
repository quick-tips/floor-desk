// How the error map draws a spot's number of errors: the area of its circle and the shade of the
// app's orange both grow with it. The list beside the map wears the same shades.

/** Lightest to darkest; one hue, each darker than the one before. */
const SHADES = ['#fb8a38', '#f56c00', '#d15600', '#ae4400', '#8c3700']
const LIGHT_INK = '#ffffff'
const DARK_INK = '#1d1d1f'

const MIN_RADIUS = 4.5
const MAX_RADIUS = 24
/** The top of the scale on the smallest maps. */
const LEAST_MAX_RADIUS = 14
/** Maps at least this large (px, the shorter side) have room for the largest circles. */
const ROOMY = 700
/**
 * The scale goes up to the worst spot, but no lower than this: on a quiet day a spot with two or
 * three errors stays small and light.
 */
const LEAST_TOP = 10

export interface SpotScale {
  /** px */
  radius: (count: number) => number
  fill: (count: number) => string
  /** The text color that reads best on `fill`. */
  ink: (count: number) => string
  /** A few counts to show in the legend, from one error to the worst spot; none without errors. */
  samples: number[]
}

const channels = (hex: string): number[] =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

/** The worst spot's radius (px) on a map of `w` by `h` px: smaller on a small map, where spots are closer. */
export const largestRadius = (w: number, h: number): number =>
  Math.round(Math.max(LEAST_MAX_RADIUS, MAX_RADIUS * Math.min(1, Math.min(w, h) / ROOMY)))

/** The scale for spots of up to `max` errors, `maxRadius` (px) the radius at its top. */
export function spotScale(max: number, maxRadius: number): SpotScale {
  const top = Math.max(LEAST_TOP, max)
  /** 0 for one error (the lightest shade) to 1 for the top of the scale. */
  const shade = (count: number): number =>
    (Math.sqrt(Math.min(Math.max(count, 1), top)) - 1) / (Math.sqrt(top) - 1)
  return {
    radius: (count) => Math.max(MIN_RADIUS, maxRadius * Math.sqrt(count / top)),
    fill: (count) => {
      const at = shade(count) * (SHADES.length - 1)
      const i = Math.min(SHADES.length - 2, Math.floor(at))
      const [a, b] = [channels(SHADES[i]), channels(SHADES[i + 1])]
      return `rgb(${a.map((v, c) => Math.round(v + (b[c] - v) * (at - i))).join(' ')})`
    },
    ink: (count) => (shade(count) < 0.1 ? DARK_INK : LIGHT_INK),
    samples: max ? [...new Set([1, Math.max(1, Math.round(max / 3)), max])] : []
  }
}
