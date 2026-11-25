import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PicksData } from '../../../shared/types'
import {
  type ActiveSeason,
  type BuddyInfo,
  buddyLines,
  type BuddyMood,
  dayOf,
  DOW,
  fmt,
  M5_LED,
  MILESTONE_STEP,
  PB_GLOW,
  shortDay
} from '../lib/picks'

// =====================================================================
// Leaf & seasonal vector shapes
// =====================================================================

const MAPLE =
  'M0 -10 L2 -5 L6 -7 L5 -2 L10 -2 L7 1 L9 4 L3 3 L1 9 L0 6 L-1 9 L-3 3 L-9 4 L-7 1 L-10 -2 L-5 -2 L-6 -7 L-2 -5 Z'
const OAK =
  'M0 -10 Q4 -8 3 -5 Q7 -4 5 -1 Q8 1 4 3 Q6 6 2 6 Q1 9 0 10 Q-1 9 -2 6 Q-6 6 -4 3 Q-8 1 -5 -1 Q-7 -4 -3 -5 Q-4 -8 0 -10 Z'
const LEAF_COLORS = ['#e8742c', '#c9472b', '#f2b33d', '#a8572a', '#d9902f', '#b83a24']
const XM_COLORS = ['#ff4d5e', '#ffd54a', '#3ddc84', '#4fc3ff', '#ff8a3d']

function LeafShape({
  x,
  y,
  sc,
  rot,
  col,
  oak = false
}: {
  x: number
  y: number
  sc: number
  rot: number
  col: string
  oak?: boolean
}): React.JSX.Element {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${sc})`}>
      <path d={oak ? OAK : MAPLE} fill={col} />
      <path d="M0 6 V13" stroke="#6b3a1e" strokeWidth="1.2" />
    </g>
  )
}

// =====================================================================
// M5 Robot SVG (Pace Buddy)
// =====================================================================

export function M5BotSvg({
  mood,
  season
}: {
  mood: BuddyMood
  season: ActiveSeason
}): React.JSX.Element {
  const c = M5_LED[mood]
  const xmas = season === 'christmas'
  const fall = season === 'fall'

  return (
    <svg viewBox="-20 -40 160 140" aria-hidden="true">
      <ellipse cx="60" cy="98" rx="62" ry="4" fill="#000" opacity=".35" />
      <g className="b-root">
        {/* Mood extras above tote */}
        {mood === 'ahead' && (
          <g className="b-extra">
            <path d="M4 -8 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5z" fill="#ffd54a" />
            <path d="M110 -16 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill="#34d27b" />
            <rect x="50" y="-6" width="14" height="12" rx="2" fill="#c8a06a" />
            <path d="M50 0 H64" stroke="#a9834f" strokeWidth="1.5" />
          </g>
        )}
        {mood === 'behind' && (
          <g className="b-extra">
            <path
              d="M-12 60 H-2 M-16 68 H-4 M-12 76 H-2"
              stroke="#9aa1b2"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path d="M118 20 Q122 28 118 32 Q114 28 118 20 Z" fill="#4fc3ff" />
          </g>
        )}
        {mood === 'goal' && (
          <g className="b-extra">
            <path d="M46 -34 H74 V-20 Q74 -6 60 -4 Q46 -6 46 -20 Z" fill="#ffd54a" />
            <path
              d="M46 -30 H38 Q38 -18 48 -16 M74 -30 H82 Q82 -18 72 -16"
              stroke="#ffd54a"
              strokeWidth="3"
              fill="none"
            />
            <rect x="56" y="-4" width="8" height="6" fill="#e0b000" />
            <rect x="48" y="2" width="24" height="5" rx="2" fill="#e0b000" />
            <path
              d="M60 -30 l2 4.5 5 .5 -3.8 3.3 1.2 4.9 -4.4-2.6 -4.4 2.6 1.2-4.9 -3.8-3.3 5-.5z"
              fill="#fff3c4"
            />
          </g>
        )}
        {mood === 'over' && (
          <g
            className="b-extra"
            fill="#9aa1b2"
            fontFamily="Bahnschrift, Barlow Condensed, sans-serif"
            fontWeight="700"
          >
            <text x="96" y="-2" fontSize="14">
              z
            </text>
            <text x="106" y="-14" fontSize="18">
              z
            </text>
          </g>
        )}
        {mood === 'pace' && (
          <g className="b-extra">
            <circle cx="110" cy="-6" r="9" fill="#34d27b" />
            <path
              d="M105.5 -6 L109 -2.5 L115 -9.5"
              stroke="#0b0d12"
              strokeWidth="2.6"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}

        {/* Seasonal tote contents */}
        {fall && mood !== 'goal' && (
          <g>
            <LeafShape x={30} y={4} sc={0.9} rot={-25} col="#e8742c" />
            <LeafShape x={48} y={0} sc={1} rot={15} col="#c9472b" />
            <LeafShape x={66} y={5} sc={0.85} rot={40} col="#f2b33d" oak />
            <LeafShape x={84} y={2} sc={0.9} rot={-10} col="#d9902f" />
          </g>
        )}
        {xmas && mood !== 'goal' && (
          <g>
            <rect x="62" y="-6" width="20" height="18" rx="2" fill="#2f9e5b" />
            <rect x="70" y="-6" width="4" height="18" fill="#ffd54a" />
            <path
              d="M72 -6 Q64 -14 66 -8 M72 -6 Q80 -14 78 -8"
              stroke="#ffd54a"
              strokeWidth="2.5"
              fill="none"
            />
            <rect x="85" y="0" width="17" height="14" rx="2" fill="#d62f3c" />
            <rect x="85" y="5" width="17" height="3.5" fill="#f5f6f8" />
          </g>
        )}

        {/* Tote */}
        <path d="M8 8 H112 L109 46 H11 Z" fill="#c3c8d0" />
        <path d="M8 8 H112 V13 H8 Z" fill="#aab0ba" />
        <path d="M11 46 H109" stroke="#9aa1ac" strokeWidth="1.5" />
        <path d="M30 14 V44 M60 14 V44 M90 14 V44" stroke="#b3b9c3" strokeWidth="1.6" />
        <rect x="48" y="19" width="24" height="6" rx="3" fill="#8d94a0" />

        {/* Black band */}
        <rect x="2" y="46" width="116" height="7" rx="2" fill="#1b1f27" />

        {/* White chassis */}
        <path d="M2 53 H118 V80 Q118 88 110 88 H10 Q2 88 2 80 Z" fill="#eef1f5" />
        <path d="M2 82 H118" stroke="#d5dae2" strokeWidth="1.2" />

        {/* LED face panel */}
        <rect x="18" y="57" width="40" height="26" rx="7" fill="#10131b" />
        <g className="b-eyes">
          {mood === 'ahead' || mood === 'goal' ? (
            <>
              <path
                d="M27 69 Q31 63 35 69"
                stroke={c}
                strokeWidth="2.6"
                fill="none"
                strokeLinecap="round"
              />
              <path
                d="M41 69 Q45 63 49 69"
                stroke={c}
                strokeWidth="2.6"
                fill="none"
                strokeLinecap="round"
              />
            </>
          ) : mood === 'behind' ? (
            <>
              <path d="M26 62 L35 64.5" stroke={c} strokeWidth="2.2" strokeLinecap="round" />
              <path d="M50 62 L41 64.5" stroke={c} strokeWidth="2.2" strokeLinecap="round" />
              <ellipse cx="31" cy="68.5" rx="3" ry="3.2" fill={c} />
              <ellipse cx="45" cy="68.5" rx="3" ry="3.2" fill={c} />
            </>
          ) : mood === 'over' ? (
            <>
              <path
                d="M27 68 Q31 71 35 68"
                stroke={c}
                strokeWidth="2.4"
                fill="none"
                strokeLinecap="round"
              />
              <path
                d="M41 68 Q45 71 49 68"
                stroke={c}
                strokeWidth="2.4"
                fill="none"
                strokeLinecap="round"
              />
            </>
          ) : (
            <>
              <ellipse cx="31" cy="67.5" rx="3.4" ry="4.2" fill={c} />
              <ellipse cx="45" cy="67.5" rx="3.4" ry="4.2" fill={c} />
            </>
          )}
        </g>

        {/* Mouth */}
        {mood === 'ahead' || mood === 'goal' ? (
          <path d="M32 74 Q38 81 44 74 Z" fill={c} />
        ) : mood === 'behind' ? (
          <path d="M33 76.5 L43 76" stroke={c} strokeWidth="2.2" strokeLinecap="round" />
        ) : mood === 'over' ? (
          <ellipse cx="38" cy="76" rx="2.4" ry="1.8" fill={c} />
        ) : (
          <path
            d="M33 74.5 Q38 79 43 74.5"
            stroke={c}
            strokeWidth="2.2"
            fill="none"
            strokeLinecap="round"
          />
        )}
        <circle cx="22.5" cy="61" r="1.6" fill="#34d27b" />

        {/* Sensor */}
        <circle cx="70" cy="66" r="4" fill="#1b1f27" />
        <circle cx="70" cy="66" r="1.5" fill="#3a4258" />

        {/* LED strips */}
        <rect className="b-ball" x="2" y="75" width="8" height="5" rx="2.5" fill={c} />
        <rect className="b-ball" x="110" y="75" width="8" height="5" rx="2.5" fill={c} />

        {/* Drive wheel */}
        <g className="b-wheels">
          <circle cx="86" cy="88" r="10" fill="#2b3245" />
          <circle cx="86" cy="88" r="6.5" fill="#dfe3ea" />
          <path d="M86 82 V94 M80 88 H92" stroke="#9aa1b2" strokeWidth="2" />
          <circle cx="86" cy="88" r="2.2" fill="#3a4258" />
        </g>

        {/* Santa hat */}
        {xmas && (
          <g className="xm-hat">
            <path d="M4 9 Q10 -26 46 -30 Q58 -28 60 -18 Q46 -22 40 -4 L42 9 Z" fill="#d62f3c" />
            <path d="M2 4 H46 Q50 4 50 9 Q50 14 46 14 H2 Q-2 14 -2 9 Q-2 4 2 4 Z" fill="#f5f6f8" />
            <circle cx="61" cy="-17" r="7" fill="#f5f6f8" />
          </g>
        )}
      </g>
    </svg>
  )
}

export function PaceBuddy({
  mood,
  info,
  season,
  variant = 'floor'
}: {
  mood: BuddyMood
  info: BuddyInfo
  season: ActiveSeason
  variant?: 'floor' | 'tv'
}): React.JSX.Element {
  const [lineIdx, setLineIdx] = useState(0)
  const [swapKey, setSwapKey] = useState(0)
  const [hopping, setHopping] = useState(false)
  const prevMood = useRef<BuddyMood | null>(null)

  useEffect(() => {
    if (prevMood.current === null || prevMood.current === mood) {
      prevMood.current = mood
      return undefined
    }
    const caughtUp = prevMood.current === 'behind' && (mood === 'pace' || mood === 'ahead')
    prevMood.current = mood
    let hopTimer: ReturnType<typeof setTimeout> | undefined
    const raf = requestAnimationFrame(() => {
      setLineIdx(0)
      setSwapKey((k) => k + 1)
      if (caughtUp) {
        setHopping(true)
        hopTimer = setTimeout(() => setHopping(false), 1900)
      }
    })
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(hopTimer)
    }
  }, [mood])

  useEffect(() => {
    const id = setInterval(() => {
      setLineIdx((i) => (i + 1) % 2)
      setSwapKey((k) => k + 1)
    }, 8000)
    return () => clearInterval(id)
  }, [])

  const [headline, sub] = buddyLines(mood, info, season)[lineIdx % 2]

  return (
    <div className={variant === 'tv' ? 'pb tv-pb' : 'pb'} aria-live="polite">
      <div
        className={`pb-bot m-${mood}${hopping ? ' hop' : ''}`}
        style={{ '--mood': PB_GLOW[mood] } as React.CSSProperties}
      >
        <div className="pb-glow" />
        <M5BotSvg mood={mood} season={season} />
      </div>
      <div key={swapKey} className={swapKey > 0 ? 'pb-bubble swap' : 'pb-bubble'}>
        {headline}
        <small>{sub}</small>
      </div>
    </div>
  )
}

// =====================================================================
// Fall decorations & drifting leaves canvas (Floor screen)
// =====================================================================

export function FallBranch(): React.JSX.Element {
  return (
    <div className="fl-branch" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <g className="twig">
          <path
            d="M104 -2 Q80 6 62 20 Q46 32 26 36"
            stroke="#6b3a1e"
            strokeWidth="3.4"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d="M74 12 Q72 22 64 30 M48 28 Q50 40 44 50"
            stroke="#6b3a1e"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
          />
          <g className="lf">
            <LeafShape x={28} y={44} sc={1.25} rot={10} col="#e8742c" />
          </g>
          <g className="lf">
            <LeafShape x={44} y={58} sc={1.1} rot={-15} col="#c9472b" />
          </g>
          <g className="lf">
            <LeafShape x={64} y={38} sc={1.2} rot={25} col="#f2b33d" />
          </g>
          <g className="lf">
            <LeafShape x={82} y={20} sc={1} rot={-20} col="#d9902f" oak />
          </g>
          <g className="lf">
            <LeafShape x={56} y={22} sc={0.9} rot={40} col="#b83a24" />
          </g>
        </g>
      </svg>
    </div>
  )
}

export function FallLatte(): React.JSX.Element {
  return (
    <div className="fl-latte" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <path
          className="steam"
          d="M42 26 Q36 16 42 8 Q48 0 42 -8"
          stroke="#e9e2d6"
          strokeWidth="3"
          fill="none"
          strokeLinecap="round"
        />
        <path
          className="steam b"
          d="M58 26 Q64 16 58 8 Q52 0 58 -8"
          stroke="#e9e2d6"
          strokeWidth="3"
          fill="none"
          strokeLinecap="round"
        />
        <g className="cup">
          <path d="M28 36 H72 L66 92 H34 Z" fill="#f4efe6" />
          <path d="M30 52 H70 L67 74 H33 Z" fill="#d9772b" />
          <LeafShape x={50} y={63} sc={0.8} rot={0} col="#f4efe6" />
          <rect x="24" y="28" width="52" height="9" rx="3" fill="#7a4a2a" />
          <rect x="34" y="23" width="32" height="6" rx="3" fill="#7a4a2a" />
          <ellipse cx="50" cy="94" rx="22" ry="3" fill="#000" opacity=".3" />
        </g>
      </svg>
    </div>
  )
}

function PumpkinGroup(): React.JSX.Element {
  return (
    <>
      <path
        d="M30 10 Q29 4 33 1"
        stroke="#4f6b2a"
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />
      <ellipse cx="18" cy="31" rx="13" ry="20" fill="#e8742c" />
      <ellipse cx="42" cy="31" rx="13" ry="20" fill="#e8742c" />
      <ellipse cx="30" cy="31" rx="13" ry="21" fill="#f08a3c" />
      <path
        d="M30 12 V50 M18 14 Q14 31 18 49 M42 14 Q46 31 42 49"
        stroke="#c45f1f"
        strokeWidth="1.2"
        fill="none"
        opacity=".6"
      />
    </>
  )
}

export function FallHarvest(): React.JSX.Element {
  return (
    <div className="fl-harvest" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <rect x="14" y="62" width="72" height="30" rx="4" fill="#d9b35b" />
        <path d="M14 70 H86 M14 78 H86 M14 86 H86" stroke="#b8923f" strokeWidth="1.5" />
        <path d="M30 62 V92 M70 62 V92" stroke="#8a5a2a" strokeWidth="3" />
        <g className="top">
          <g transform="translate(26 26) scale(.9)">
            <PumpkinGroup />
          </g>
        </g>
        <LeafShape x={16} y={60} sc={0.9} rot={-30} col="#c9472b" />
        <LeafShape x={84} y={58} sc={0.9} rot={35} col="#f2b33d" />
        <LeafShape x={74} y={94} sc={0.8} rot={70} col="#e8742c" oak />
        <LeafShape x={22} y={95} sc={0.7} rot={-60} col="#a8572a" />
        <ellipse cx="50" cy="96" rx="40" ry="3" fill="#000" opacity=".3" />
      </svg>
    </div>
  )
}

export function FallGourds(): React.JSX.Element {
  return (
    <div className="fl-gourds" aria-hidden="true">
      <svg viewBox="0 0 60 54">
        <PumpkinGroup />
      </svg>
      <svg viewBox="0 0 40 54">
        <path
          d="M20 6 Q19 2 22 0"
          stroke="#4f6b2a"
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M20 6 Q12 8 13 20 Q4 28 8 42 Q12 54 20 54 Q28 54 32 42 Q36 28 27 20 Q28 8 20 6 Z"
          fill="#f2c94c"
        />
        <path d="M20 22 Q14 34 18 52" stroke="#5f8a3a" strokeWidth="2" fill="none" opacity=".7" />
      </svg>
    </div>
  )
}

interface LeafParticle {
  x: number
  y: number
  vx: number
  vy: number
  s: number
  r: number
  vr: number
  sw: number
  c: string
  p: number
}

export function FallLeaves({ active }: { active: boolean }): React.JSX.Element | null {
  const backRef = useRef<HTMLCanvasElement>(null)
  const frontRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!active) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const paths = [new Path2D(MAPLE), new Path2D(OAK)]
    const back: LeafParticle[] = []
    const front: LeafParticle[] = []
    let raf = 0

    const fit = (cv: HTMLCanvasElement): void => {
      const d = Math.min(2, window.devicePixelRatio || 1)
      const r = cv.getBoundingClientRect()
      const w = Math.round(r.width * d)
      const h = Math.round(r.height * d)
      if (cv.width !== w || cv.height !== h) {
        cv.width = w
        cv.height = h
      }
    }

    const mk = (cv: HTMLCanvasElement, isFront: boolean): LeafParticle => {
      const d = Math.min(2, window.devicePixelRatio || 1)
      return isFront
        ? {
            x: -40 * d,
            y: Math.random() * cv.height * 0.7,
            vx: (6 + Math.random() * 6) * d,
            vy: (0.6 + Math.random() * 1.4) * d,
            s: (1.6 + Math.random() * 1.4) * d,
            r: Math.random() * 6,
            vr: 0.05 + Math.random() * 0.08,
            sw: Math.random() * 6,
            c: LEAF_COLORS[Math.floor(Math.random() * 6)],
            p: Math.random() < 0.7 ? 0 : 1
          }
        : {
            x: Math.random() * cv.width,
            y: -20 - Math.random() * cv.height,
            vx: (Math.random() - 0.3) * 0.5 * d,
            vy: (0.5 + Math.random() * 0.7) * d,
            s: (1 + Math.random() * 1.2) * d,
            r: Math.random() * 6,
            vr: (Math.random() - 0.5) * 0.04,
            sw: Math.random() * 6,
            c: LEAF_COLORS[Math.floor(Math.random() * 6)],
            p: Math.random() < 0.7 ? 0 : 1
          }
    }

    const draw = (cv: HTMLCanvasElement, list: LeafParticle[], isFront: boolean): void => {
      const ctx = cv.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, cv.width, cv.height)
      for (let i = list.length - 1; i >= 0; i--) {
        const L = list[i]
        L.sw += 0.02
        L.x += L.vx + Math.sin(L.sw) * (isFront ? 0.8 : 0.6)
        L.y += L.vy
        L.r += L.vr
        if ((isFront && L.x > cv.width + 60) || L.y > cv.height + 30) {
          if (isFront) {
            list.splice(i, 1)
            continue
          }
          Object.assign(L, mk(cv, false), { y: -20 })
        }
        ctx.save()
        ctx.translate(L.x, L.y)
        ctx.rotate(L.r)
        ctx.scale(L.s * Math.cos(L.sw * 1.3) || 0.3, L.s)
        ctx.globalAlpha = isFront ? 0.95 : 0.55
        ctx.fillStyle = L.c
        ctx.fill(paths[L.p])
        ctx.restore()
      }
    }

    const gust = (): void => {
      const cv = frontRef.current
      if (!cv) return
      fit(cv)
      for (let i = 0; i < 14; i++) {
        const L = mk(cv, true)
        L.x -= i * 45
        front.push(L)
      }
    }

    const loop = (): void => {
      const bCv = backRef.current
      const fCv = frontRef.current
      if (bCv) {
        fit(bCv)
        while (back.length < 26) back.push(mk(bCv, false))
        draw(bCv, back, false)
      }
      if (fCv && front.length > 0) {
        fit(fCv)
        draw(fCv, front, true)
        if (!front.length) fCv.getContext('2d')?.clearRect(0, 0, fCv.width, fCv.height)
      }
      raf = requestAnimationFrame(loop)
    }

    raf = requestAnimationFrame(loop)
    const gustInit = setTimeout(gust, 8000)
    const gustInt = setInterval(gust, 120000)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(gustInit)
      clearInterval(gustInt)
    }
  }, [active])

  if (!active) return null
  return (
    <>
      <canvas ref={backRef} className="fl-back" aria-hidden="true" />
      <canvas ref={frontRef} className="fl-front on" aria-hidden="true" />
    </>
  )
}

// =====================================================================
// Christmas Lights, Snow & Flying Reindeer M5 Sleigh
// =====================================================================

export function ChristmasLights({ active }: { active: boolean }): React.JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  const [dims, setDims] = useState({ w: 0, h: 0 })

  useLayoutEffect(() => {
    if (!active) return
    const el = ref.current
    if (!el) return
    const upd = (): void => setDims({ w: el.clientWidth, h: el.clientHeight })
    upd()
    const ro = new ResizeObserver(upd)
    ro.observe(el)
    return () => ro.disconnect()
  }, [active])

  if (!active) return null
  const { w, h } = dims
  const n = w > 0 && h > 0 ? Math.max(8, Math.round(w / Math.max(44, h * 1.7))) : 0
  const step = n > 0 ? w / n : 0
  const r = h * 0.17
  const low = h * 0.4
  let wire = `M0 ${h * 0.16}`
  for (let i = 0; i < n; i++) {
    const x0 = i * step
    const mx = x0 + step / 2
    wire += ` Q${mx.toFixed(1)} ${(h * 0.64).toFixed(1)} ${(x0 + step).toFixed(1)} ${(h * 0.16).toFixed(1)}`
  }

  return (
    <div ref={ref} className="xm-lights" aria-hidden="true">
      {n > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
          <path d={wire} stroke="#1d5a34" strokeWidth={Math.max(2, h * 0.055)} fill="none" />
          {Array.from({ length: n }, (_, i) => {
            const mx = i * step + step / 2
            const c = XM_COLORS[i % XM_COLORS.length]
            return (
              <g
                key={i}
                className="xb"
                style={{ animationDelay: `${((i * 0.53) % 2).toFixed(2)}s` }}
              >
                <rect
                  x={mx - r * 0.45}
                  y={low - r * 0.25}
                  width={r * 0.9}
                  height={r * 0.75}
                  rx={1.5}
                  fill="#39404f"
                />
                <ellipse
                  cx={mx}
                  cy={low + r * 1.3}
                  rx={r * 0.72}
                  ry={r}
                  fill={c}
                  style={{ color: c }}
                />
              </g>
            )
          })}
        </svg>
      )}
    </div>
  )
}

function ReindeerM5({ x }: { x: number }): React.JSX.Element {
  return (
    <g transform={`translate(${x} 0)`}>
      <path
        d="M30 22 L26 8 M27 13 L21 9 M30 22 L36 7 M34 12 L40 8"
        stroke="#8a5a2a"
        strokeWidth="2.6"
        strokeLinecap="round"
        fill="none"
      />
      <rect x="6" y="22" width="44" height="12" rx="2" fill="#c3c8d0" />
      <rect x="4" y="33" width="48" height="4" rx="1" fill="#1b1f27" />
      <path d="M4 37 H52 V48 Q52 52 48 52 H8 Q4 52 4 48 Z" fill="#eef1f5" />
      <rect x="30" y="39" width="16" height="10" rx="3" fill="#10131b" />
      <circle cx="35" cy="44" r="1.6" fill="#34d27b" />
      <circle cx="41" cy="44" r="1.6" fill="#34d27b" />
      <circle className="xm-nose" cx="53" cy="45" r="3.4" fill="#ff3b4b" />
      <g className="xm-wheel">
        <circle cx="16" cy="53" r="5" fill="#2b3245" />
        <path d="M16 49 V57 M12 53 H20" stroke="#9aa1b2" strokeWidth="1.4" />
      </g>
    </g>
  )
}

export function ChristmasSnowAndSleigh({
  active,
  shiftEnded
}: {
  active: boolean
  shiftEnded: boolean
}): React.JSX.Element | null {
  const snowRef = useRef<HTMLCanvasElement>(null)
  const sleighRef = useRef<HTMLDivElement>(null)
  const [flying, setFlying] = useState(false)

  useEffect(() => {
    if (!active) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const cv = snowRef.current
    if (!cv) return
    interface Flake {
      x: number
      y: number
      r: number
      vy: number
      vx: number
      sw: number
      a: number
    }
    const flakes: Flake[] = []
    let raf = 0

    const fit = (): void => {
      const d = Math.min(2, window.devicePixelRatio || 1)
      const r = cv.getBoundingClientRect()
      const w = Math.round(r.width * d)
      const h = Math.round(r.height * d)
      if (cv.width !== w || cv.height !== h) {
        cv.width = w
        cv.height = h
      }
    }
    const mk = (anywhere: boolean): Flake => {
      const d = Math.min(2, window.devicePixelRatio || 1)
      return {
        x: Math.random() * cv.width,
        y: anywhere ? Math.random() * cv.height : -10,
        r: (0.8 + Math.random() * 2.4) * d,
        vy: (0.35 + Math.random() * 0.9) * d,
        vx: (Math.random() - 0.5) * 0.3 * d,
        sw: Math.random() * 6,
        a: 0.45 + Math.random() * 0.5
      }
    }
    const loop = (): void => {
      fit()
      while (flakes.length < 90) flakes.push(mk(flakes.length < 60))
      const ctx = cv.getContext('2d')
      if (ctx) {
        ctx.clearRect(0, 0, cv.width, cv.height)
        for (const f of flakes) {
          f.sw += 0.015
          f.y += f.vy
          f.x += f.vx + Math.sin(f.sw) * 0.35
          if (f.y > cv.height + 8) Object.assign(f, mk(false))
          ctx.globalAlpha = f.a
          ctx.fillStyle = '#ffffff'
          ctx.beginPath()
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [active])

  useEffect(() => {
    if (!active || shiftEnded) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let t: ReturnType<typeof setTimeout> | undefined
    const fly = (): void => {
      setFlying(true)
      const el = sleighRef.current
      if (el) {
        const anim = el.animate(
          [
            { transform: 'translateX(-110%) translateY(0)' },
            { transform: 'translateX(calc(100vw + 10%)) translateY(-30%)' }
          ],
          { duration: 12000, easing: 'linear' }
        )
        anim.onfinish = anim.oncancel = () => setFlying(false)
      }
      t = setTimeout(fly, 10 * 60000)
    }
    t = setTimeout(fly, 25000)
    return () => clearTimeout(t)
  }, [active, shiftEnded])

  if (!active) return null
  return (
    <>
      <canvas ref={snowRef} className="xm-snow" aria-hidden="true" />
      <div ref={sleighRef} className="xm-sleigh" hidden={!flying} aria-hidden="true">
        <svg viewBox="0 0 640 110" aria-hidden="true">
          <g className="xm-trail">
            <path d="M10 70 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3z" fill="#ffd54a" />
            <path d="M60 52 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill="#fff3c4" />
            <path d="M100 84 l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2z" fill="#ffd54a" />
          </g>
          <path
            d="M290 64 Q360 40 420 50 M290 64 Q420 60 500 50 M290 64 Q480 70 580 50"
            stroke="#c9a14a"
            strokeWidth="2"
            fill="none"
          />
          <ReindeerM5 x={392} />
          <ReindeerM5 x={472} />
          <ReindeerM5 x={552} />
          <g>
            <rect x="178" y="26" width="26" height="22" rx="3" fill="#2f9e5b" />
            <rect x="189" y="26" width="4" height="22" fill="#ffd54a" />
            <rect x="206" y="32" width="24" height="16" rx="3" fill="#4fc3ff" />
            <rect x="206" y="38" width="24" height="3.5" fill="#f5f6f8" />
            <rect x="160" y="36" width="20" height="14" rx="2" fill="#c3c8d0" />
            <g transform="translate(240 14) scale(.5)">
              <rect x="6" y="22" width="44" height="12" rx="2" fill="#c3c8d0" />
              <path d="M4 37 H52 V50 H4 Z" fill="#eef1f5" />
              <rect x="30" y="39" width="16" height="10" rx="3" fill="#10131b" />
              <path d="M8 22 Q14 -6 40 -4 Q50 -2 50 6 Q40 2 36 14 L38 22 Z" fill="#d62f3c" />
              <rect x="4" y="18" width="40" height="7" rx="3.5" fill="#f5f6f8" />
              <circle cx="51" cy="6" r="4.5" fill="#f5f6f8" />
            </g>
            <path
              d="M150 48 H292 Q300 48 296 60 L288 76 Q284 82 276 82 H170 Q150 82 146 64 Z"
              fill="#d62f3c"
            />
            <path d="M150 52 H292" stroke="#ffd54a" strokeWidth="3" />
            <path
              d="M140 94 H290 Q306 94 306 84"
              stroke="#ffd54a"
              strokeWidth="4"
              fill="none"
              strokeLinecap="round"
            />
            <path d="M176 82 V94 M262 82 V94" stroke="#ffd54a" strokeWidth="3" />
          </g>
        </svg>
      </div>
    </>
  )
}

// =====================================================================
// Pick-bot Party Celebration (1,000s & New Record)
// =====================================================================

export interface PartyState {
  count: number
  record: boolean
  goal: number
}

const BOT_COLORS: [string, string][] = [
  ['#8f84ff', '#ffd54a'],
  ['#34d27b', '#ffffff'],
  ['#ff8a3d', '#4fc3ff'],
  ['#4fc3ff', '#ffd54a'],
  ['#ff6b9a', '#ffffff']
]
const FALL_BOTS: [string, string][] = [
  ['#e8742c', '#ffffff'],
  ['#c9472b', '#ffd54a'],
  ['#f2b33d', '#ffffff'],
  ['#a8572a', '#ffd54a'],
  ['#d9902f', '#ffffff']
]
const XM_BOTS: [string, string][] = [
  ['#d62f3c', '#ffffff'],
  ['#2f9e5b', '#ffd54a'],
  ['#d62f3c', '#ffd54a'],
  ['#2f9e5b', '#ffffff'],
  ['#d62f3c', '#ffffff']
]

function CutePartyBot({
  body,
  face,
  xmas
}: {
  body: string
  face: string
  xmas: boolean
}): React.JSX.Element {
  return (
    <svg viewBox="0 0 100 120" aria-hidden="true">
      {xmas ? (
        <>
          <path d="M14 26 Q24 -14 64 -10 Q78 -6 78 6 Q62 -2 58 16 L86 26 Z" fill="#d62f3c" />
          <rect x="8" y="20" width="84" height="12" rx="6" fill="#f5f6f8" />
          <circle className="ball" cx="79" cy="7" r="7" fill="#f5f6f8" />
        </>
      ) : (
        <>
          <line
            x1="50"
            y1="24"
            x2="50"
            y2="8"
            stroke="#c9cfdb"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle className="ball" cx="50" cy="7" r="6" fill={face} />
        </>
      )}
      <rect x="10" y="24" width="80" height="70" rx="20" fill={body} />
      <rect x="20" y="36" width="60" height="36" rx="12" fill="#10131b" />
      <ellipse className="eye" cx="38" cy="50" rx="6" ry="7" fill={face} />
      <ellipse className="eye" cx="62" cy="50" rx="6" ry="7" fill={face} />
      <path
        d="M40 61 Q50 69 60 61"
        stroke={face}
        strokeWidth="3.5"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="26" cy="60" r="4" fill="#ff8fb1" opacity=".55" />
      <circle cx="74" cy="60" r="4" fill="#ff8fb1" opacity=".55" />
      <rect x="18" y="92" width="64" height="10" rx="5" fill="#2b3245" />
      <circle cx="28" cy="106" r="10" fill="#1d2230" stroke="#3a4258" strokeWidth="3" />
      <circle cx="72" cy="106" r="10" fill="#1d2230" stroke="#3a4258" strokeWidth="3" />
    </svg>
  )
}

export function PickBotParty({
  party,
  season,
  onDone
}: {
  party: PartyState | null
  season: ActiveSeason
  onDone: () => void
}): React.JSX.Element | null {
  const confettiRef = useRef<HTMLCanvasElement>(null)
  const botsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!party) return
    const secs = party.record ? 15 : 10
    const endTimer = setTimeout(onDone, secs * 1000)

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return () => clearTimeout(endTimer)
    }

    const cv = confettiRef.current
    if (!cv) return () => clearTimeout(endTimer)
    cv.width = window.innerWidth
    cv.height = window.innerHeight
    const ctx = cv.getContext('2d')
    if (!ctx) return () => clearTimeout(endTimer)

    const cols =
      season === 'christmas'
        ? ['#d62f3c', '#2f9e5b', '#ffd54a', '#ffffff', '#7fd3ff', '#ff4d5e']
        : season === 'fall'
          ? ['#e8742c', '#c9472b', '#f2b33d', '#a8572a', '#ffd54a', '#ffffff']
          : ['#8f84ff', '#34d27b', '#ffd54a', '#ff6b5e', '#4fc3ff', '#ffffff']

    interface Confetto {
      x: number
      y: number
      vx: number
      vy: number
      s: number
      r: number
      vr: number
      c: string
    }
    const P: Confetto[] = []
    const t0 = performance.now()
    let nextBurst = 1.1
    let bot = 0
    let raf = 0

    const add = (x: number, y: number, n: number, sp: number, up: number): void => {
      for (let k = 0; k < n; k++) {
        P.push({
          x,
          y,
          vx: (Math.random() - 0.5) * sp,
          vy: -(Math.random() * up + up * 0.4),
          s: 6 + Math.random() * 8,
          r: Math.random() * 6,
          vr: (Math.random() - 0.5) * 0.3,
          c: cols[Math.floor(Math.random() * cols.length)]
        })
      }
    }

    const tick = (now: number): void => {
      const t = (now - t0) / 1000
      if (t >= nextBurst && t < secs - 1.5) {
        const els = botsRef.current?.querySelectorAll('.party-bot')
        const el = els?.[bot % 5]
        if (el) {
          const r = el.getBoundingClientRect()
          add(r.left + r.width / 2, r.top + r.height * 0.1, party.record ? 46 : 32, 16, 15)
        }
        bot++
        nextBurst += party.record ? 0.45 : 0.7
      }
      if (party.record && t < secs - 2 && Math.random() < 0.5) {
        P.push({
          x: Math.random() * cv.width,
          y: -10,
          vx: (Math.random() - 0.5) * 2,
          vy: Math.random() * 3,
          s: 6 + Math.random() * 7,
          r: 0,
          vr: 0.1,
          c: cols[Math.floor(Math.random() * cols.length)]
        })
      }
      ctx.clearRect(0, 0, cv.width, cv.height)
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i]
        p.vy += 0.42
        p.vx *= 0.99
        p.x += p.vx
        p.y += p.vy
        p.r += p.vr
        if (p.y > cv.height + 20) {
          P.splice(i, 1)
          continue
        }
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.r)
        ctx.fillStyle = p.c
        ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2)
        ctx.restore()
      }
      if (t < secs) raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => {
      clearTimeout(endTimer)
      cancelAnimationFrame(raf)
    }
  }, [party, season, onDone])

  if (!party) return null

  const xmas = season === 'christmas'
  const fall = season === 'fall'
  const colors: [string, string][] = party.record
    ? BOT_COLORS.map((_, i) => (i % 2 ? ['#ffb547', '#4fc3ff'] : ['#ffd54a', '#ffffff']))
    : xmas
      ? XM_BOTS
      : fall
        ? FALL_BOTS
        : BOT_COLORS

  const { count: m, record, goal } = party
  const subText = record
    ? `${fmt(m)} picks and counting — amazing work, team!`
    : `${xmas ? 'Ho ho ho! 🎅 ' : fall ? 'Un-be-leaf-able! 🍁 ' : ''}${
        m > goal
          ? 'Past the record — every pick is a new high!'
          : m === MILESTONE_STEP
            ? 'Great start — keep it rolling!'
            : goal - m <= MILESTONE_STEP
              ? 'Record in sight — finish strong!'
              : `${fmt(goal - m)} to the record — keep pushing!`
      }`

  return (
    <>
      <canvas ref={confettiRef} className="f-confetti" aria-hidden="true" />
      <div className={`f-party${record ? '' : ' pop'}`} role="status" aria-live="polite">
        <div className="party-card">
          <div className="party-banner">
            {record ? '🏆 New record!' : `${fmt(m)} picks!`}
            <small>{subText}</small>
          </div>
          <div className="party-floor" />
          <div ref={botsRef} className="party-bots">
            {colors.map(([b, f], i) => (
              <div
                key={i}
                className="party-bot"
                style={
                  {
                    '--i': i,
                    '--tilt': i % 2 ? 8 : -8
                  } as React.CSSProperties
                }
              >
                {record && i === 2 && (
                  <svg className="trophy" viewBox="0 0 64 64" aria-hidden="true">
                    <path d="M18 6 H46 V22 Q46 38 32 40 Q18 38 18 22 Z" fill="#ffd54a" />
                    <path
                      d="M18 10 H8 Q8 26 20 28 M46 10 H56 Q56 26 44 28"
                      stroke="#ffd54a"
                      strokeWidth="4"
                      fill="none"
                    />
                    <rect x="28" y="40" width="8" height="10" fill="#e0b000" />
                    <rect x="18" y="50" width="28" height="8" rx="2" fill="#e0b000" />
                    <path
                      d="M26 14 L28 20 L34 20 L29 24 L31 30 L26 26 L21 30 L23 24 L18 20 L24 20 Z"
                      fill="#fff3c4"
                      transform="translate(6 0)"
                    />
                  </svg>
                )}
                <div>
                  <CutePartyBot body={b} face={f} xmas={xmas} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

// =====================================================================
// Shift-Over Sleep Screen + Transitions (blinds, drive, blink, dim)
// =====================================================================

function XmasTree({
  x,
  base,
  hgt,
  seed
}: {
  x: number
  base: number
  hgt: number
  seed: number
}): React.JSX.Element {
  const w = hgt * 0.62
  const sr = hgt * 0.05
  const sy = base - hgt - sr * 0.4
  return (
    <g>
      <rect
        x={x - hgt * 0.04}
        y={base - hgt * 0.08}
        width={hgt * 0.08}
        height={hgt * 0.1}
        fill="#4a2f1f"
      />
      <path
        d={`M${x} ${base - hgt * 0.62} L${x + w / 2} ${base - hgt * 0.06} L${x - w / 2} ${base - hgt * 0.06} Z`}
        fill="#17462d"
      />
      <path
        d={`M${x} ${base - hgt * 0.84} L${x + (w * 0.78) / 2} ${base - hgt * 0.34} L${x - (w * 0.78) / 2} ${base - hgt * 0.34} Z`}
        fill="#1d5a38"
      />
      <path
        d={`M${x} ${base - hgt} L${x + (w * 0.55) / 2} ${base - hgt * 0.58} L${x - (w * 0.55) / 2} ${base - hgt * 0.58} Z`}
        fill="#236b43"
      />
      {Array.from({ length: 16 }, (_, i) => {
        const f = ((seed * 7 + i * 13) % 97) / 97
        const g = ((seed * 3 + i * 29) % 89) / 89
        const y = base - hgt * (0.1 + 0.8 * f)
        const span = (1 - f * 0.85) * w * 0.42
        return (
          <circle
            key={i}
            className="xt"
            cx={x + (g - 0.5) * 2 * span}
            cy={y}
            r={hgt * 0.018}
            fill={XM_COLORS[i % 5]}
            style={{ animationDelay: `${((i * 0.31) % 2).toFixed(2)}s` }}
          />
        )
      })}
      <path
        d={`M${x} ${sy - sr} L${x + sr * 0.3} ${sy - sr * 0.3} L${x + sr} ${sy - sr * 0.3} L${x + sr * 0.45} ${sy + sr * 0.15} L${x + sr * 0.65} ${sy + sr} L${x} ${sy + sr * 0.5} L${x - sr * 0.65} ${sy + sr} L${x - sr * 0.45} ${sy + sr * 0.15} L${x - sr} ${sy - sr * 0.3} L${x - sr * 0.3} ${sy - sr * 0.3} Z`}
        fill="#ffd54a"
        className="xs"
      />
    </g>
  )
}

export function SleepOverlay({
  wantSleep,
  data,
  todayTotal,
  goal,
  season,
  clock,
  onExit
}: {
  wantSleep: boolean
  data: PicksData
  todayTotal: number
  goal: number
  season: ActiveSeason
  clock: string
  onExit: () => void
}): React.JSX.Element | null {
  const [shown, setShown] = useState(wantSleep)
  const [botMood, setBotMood] = useState<BuddyMood>('over')
  const [fxActive, setFxActive] = useState(false)
  const [driveDir, setDriveDir] = useState<'sleep' | 'wake' | null>(null)
  const sleepRef = useRef<HTMLElement>(null)
  const botWrapRef = useRef<HTMLDivElement>(null)
  const infoRef = useRef<HTMLDivElement>(null)
  const edgeRef = useRef<HTMLDivElement>(null)
  const fxBotRef = useRef<HTMLDivElement>(null)
  const lidTRef = useRef<HTMLDivElement>(null)
  const lidBRef = useRef<HTMLDivElement>(null)
  const glowRef = useRef<HTMLDivElement>(null)
  const runRef = useRef(0)
  const prevWant = useRef(wantSleep)

  useEffect(() => {
    if (prevWant.current === wantSleep) return
    prevWant.current = wantSleep
    const run = ++runRef.current
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const fxName = data.sleep_fx ?? 'blinds'

    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const ok = (): boolean => runRef.current === run

    const runTransition = async (): Promise<void> => {
      await wait(0)
      if (!ok()) return
      if (reduce || fxName === 'none') {
        setFxActive(false)
        setDriveDir(null)
        setBotMood('over')
        setShown(wantSleep)
        return
      }
      setFxActive(true)
      if (wantSleep) {
        setBotMood('over')
        setShown(true)
        await wait(20)
        if (!ok()) return
        const sl = sleepRef.current
        if (fxName === 'blinds' && sl && edgeRef.current) {
          const D = 2800
          const ease = 'cubic-bezier(.45,0,.25,1)'
          edgeRef.current.hidden = false
          sl.animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0% 0)' }], {
            duration: D,
            easing: ease
          })
          edgeRef.current.animate([{ top: '0%' }, { top: '100%' }], {
            duration: D,
            easing: ease,
            fill: 'forwards'
          })
          botWrapRef.current?.animate(
            [
              { opacity: 0, transform: 'translateY(-70%)' },
              { opacity: 1, transform: 'translateY(5%)', offset: 0.75 },
              { opacity: 1, transform: 'none' }
            ],
            { duration: 1200, delay: D - 500, easing: 'ease-out', fill: 'backwards' }
          )
          infoRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 900,
            delay: D - 200,
            fill: 'backwards'
          })
          await wait(D + 800)
        } else if (fxName === 'drive' && sl && fxBotRef.current) {
          const D = 3200
          const ease = 'cubic-bezier(.55,0,.35,1)'
          setDriveDir('sleep')
          fxBotRef.current.hidden = false
          sl.animate([{ clipPath: 'inset(0 0 0 100%)' }, { clipPath: 'inset(0 0 0 0%)' }], {
            duration: D,
            easing: ease
          })
          fxBotRef.current.animate(
            [
              { left: '100%', transform: 'translateX(5%)' },
              { left: '0%', transform: 'translateX(-100%)' }
            ],
            { duration: D, easing: ease, fill: 'forwards' }
          )
          await wait(D + 400)
        } else if (fxName === 'blink' && sl && lidTRef.current && lidBRef.current) {
          const steps = [0, 55, 20, 78, 40, 100]
          const D = 2800
          sl.style.opacity = '0'
          lidTRef.current.hidden = false
          lidBRef.current.hidden = false
          const kf = (dir: number): Keyframe[] =>
            steps.map((v, i) => ({
              transform: `translateY(${dir * (100 - v)}%)`,
              offset: i / (steps.length - 1)
            }))
          lidTRef.current.animate(kf(-1), { duration: D, easing: 'ease-in-out', fill: 'forwards' })
          lidBRef.current.animate(kf(1), { duration: D, easing: 'ease-in-out', fill: 'forwards' })
          await wait(D + 300)
          if (!ok()) return
          sl.style.opacity = '1'
          lidTRef.current.animate(
            [{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }],
            {
              duration: 1400,
              easing: 'ease-out',
              fill: 'forwards'
            }
          )
          lidBRef.current.animate(
            [{ transform: 'translateY(0)' }, { transform: 'translateY(100%)' }],
            {
              duration: 1400,
              easing: 'ease-out',
              fill: 'forwards'
            }
          )
          await wait(1500)
        } else if (sl) {
          sl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1600, easing: 'ease-out' })
          await wait(1700)
        }
      } else {
        // Waking up
        setBotMood('start')
        await wait(1400)
        if (!ok()) return
        const sl = sleepRef.current
        if (sl && glowRef.current) {
          glowRef.current.hidden = false
          glowRef.current.animate([{ opacity: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 0 }], {
            duration: 2400
          })
          sl.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 1800,
            easing: 'ease-in-out',
            fill: 'forwards'
          })
          await wait(1900)
        }
        if (ok()) setShown(false)
      }

      if (ok()) {
        if (edgeRef.current) edgeRef.current.hidden = true
        if (fxBotRef.current) fxBotRef.current.hidden = true
        if (lidTRef.current) lidTRef.current.hidden = true
        if (lidBRef.current) lidBRef.current.hidden = true
        if (glowRef.current) glowRef.current.hidden = true
        setDriveDir(null)
        setFxActive(false)
      }
    }

    void runTransition()
  }, [wantSleep, data.sleep_fx])

  if (!shown && !fxActive) return null

  const xmas = season === 'christmas'
  const s = data.shift ?? { ended: false }
  const note =
    (s.auto
      ? `Ended automatically at ${s.at ?? ''} (no new pick for ${s.idle ?? 120} min)`
      : `Shift ended at ${s.at ?? ''}`) + ' · back on as soon as picking starts'

  return (
    <>
      {fxActive && (
        <div className={`qp-fx${xmas ? ' xmas' : ''}`} aria-hidden="true">
          <div ref={glowRef} className="fx-glow" hidden />
          <div ref={edgeRef} className="fx-edge" hidden />
          <div ref={fxBotRef} className="fx-bot" hidden>
            {driveDir && (
              <div className={`pb fx-pb${driveDir === 'wake' ? ' fx-flip' : ''}`}>
                <div className={`pb-bot m-${driveDir === 'wake' ? 'ahead' : 'behind'}`}>
                  <M5BotSvg mood={driveDir === 'wake' ? 'ahead' : 'behind'} season={season} />
                </div>
              </div>
            )}
          </div>
          <div ref={lidTRef} className="fx-lid-t" hidden />
          <div ref={lidBRef} className="fx-lid-b" hidden />
        </div>
      )}

      {shown && (
        <section ref={sleepRef} className={`sleep${xmas ? ' xmas' : ''}`} aria-label="Shift over">
          {xmas && (
            <div className="xm-scene" aria-hidden="true">
              <svg
                viewBox="0 0 1600 900"
                preserveAspectRatio="xMidYMax slice"
                width="100%"
                height="100%"
              >
                <circle cx="1390" cy="150" r="62" fill="#f4f1de" opacity=".92" />
                <circle cx="1370" cy="135" r="11" fill="#e2dcc4" />
                <circle cx="1410" cy="170" r="8" fill="#e2dcc4" />
                <path d="M0 800 Q260 750 560 790 T1120 780 T1600 770 V900 H0 Z" fill="#cfd9ec" />
                <XmasTree x={120} base={828} hgt={430} seed={1} />
                <XmasTree x={300} base={846} hgt={250} seed={2} />
                <XmasTree x={1500} base={822} hgt={300} seed={3} />
                <path d="M0 852 Q380 815 800 846 T1600 832 V900 H0 Z" fill="#eef3fb" />
              </svg>
            </div>
          )}
          <ChristmasLights active={xmas} />
          <div className="sl-top">
            <div className="sl-title">
              Quicktron picks{' '}
              <span>
                · {DOW[dayOf(data.today)]} {shortDay(data.today)}
              </span>
              {xmas && (
                <b className="xm-tag" aria-hidden="true">
                  🎄 Merry Christmas
                </b>
              )}
            </div>
            <div className="sl-right">
              <span className="tv-clock">{clock}</span>
              <button type="button" className="sl-exit" onClick={onExit}>
                ✕ Exit
              </button>
            </div>
          </div>
          <div className="sl-main">
            <div ref={botWrapRef} className="sl-botwrap">
              <div className="pb sl-pb" aria-hidden="true">
                <div
                  className={`pb-bot m-${botMood}`}
                  style={{ '--mood': PB_GLOW[botMood] } as React.CSSProperties}
                >
                  <div className="pb-glow" />
                  <M5BotSvg mood={botMood} season={season} />
                </div>
              </div>
              {botMood === 'over' && (
                <div className="sl-z" aria-hidden="true">
                  <span>z</span>
                  <span>Z</span>
                  <span>Z</span>
                </div>
              )}
            </div>
            <div ref={infoRef} className="sl-info">
              <div className="sl-label">Shift over</div>
              <div className="sl-cap">Total picks today</div>
              <div className={`sl-count${todayTotal > goal ? ' rec' : ''}`}>{fmt(todayTotal)}</div>
              <div className="sl-rec">
                {todayTotal > goal ? (
                  <>
                    🏆 New record! Old record <b>{fmt(goal)}</b>
                  </>
                ) : (
                  <>
                    Record <b>{fmt(goal)}</b>
                  </>
                )}
              </div>
              <div className="sl-note">{note}</div>
            </div>
          </div>
        </section>
      )}
    </>
  )
}
