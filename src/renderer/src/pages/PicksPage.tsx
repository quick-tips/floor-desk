import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, Loader2, MapPin, RefreshCw, Settings as SettingsIcon } from 'lucide-react'
import {
  ALL_LOCATIONS,
  type Location,
  type PicksData,
  type PicksResult,
  type PicksSeasonSetting,
  picksServerOf,
  type Settings
} from '../../../shared/types'
import { Button, Empty } from '../components/ui'
import PicksChart from '../components/PicksChart'
import {
  ChristmasLights,
  ChristmasSnowAndSleigh,
  FallBranch,
  FallGourds,
  FallHarvest,
  FallLatte,
  FallLeaves,
  PaceBuddy,
  type PartyState,
  PickBotParty,
  SleepOverlay
} from '../components/PicksBuddy'
import { activeLocationOf, api, useAutoRefresh, useSettings } from '../lib/hooks'
import { useNav } from '../lib/nav'
import {
  type ActiveSeason,
  buddyMood,
  clockText,
  computePicksModel,
  dayOf,
  DOW,
  fmt,
  getWorkRows,
  getWorkTotals,
  hourLabel,
  HOURS,
  inPeriod,
  liveHours,
  MILESTONE_STEP,
  MILESTONES,
  monthName,
  monthOf,
  monthsIn,
  pct,
  periodOptions,
  reloadText,
  resolveSeason,
  shortDay,
  srcText,
  sum,
  workName
} from '../lib/picks'
import '../assets/picks.css'

type ScreenMode = 'office' | 'floor' | 'tv'

const LAST_COUNT_PREFIX = 'quicktronPicksLastCount:'

function readLastCount(locationId: string, today: string): number | null {
  try {
    const v = localStorage.getItem(`${LAST_COUNT_PREFIX}${locationId}:${today}`)
    return v === null ? null : Number(v)
  } catch {
    return null
  }
}

function saveLastCount(locationId: string, today: string, n: number): void {
  try {
    localStorage.setItem(`${LAST_COUNT_PREFIX}${locationId}:${today}`, String(n))
  } catch {
    // ignore storage quota errors
  }
}

/** Smoothly rolls up a displayed count when new picks arrive. */
function useAnimatedCount(target: number, active: boolean): number {
  const [displayed, setDisplayed] = useState(target)
  const shownRef = useRef(target)

  useEffect(() => {
    if (!active) {
      shownRef.current = target
      return
    }
    const from = shownRef.current
    shownRef.current = target
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduce || from === target || Math.abs(target - from) > 1500) {
      const id = requestAnimationFrame(() => setDisplayed(target))
      return () => cancelAnimationFrame(id)
    }
    const t0 = performance.now()
    const dur = 700
    let raf = 0
    const step = (now: number): void => {
      const k = Math.min(1, (now - t0) / dur)
      const ease = 1 - Math.pow(1 - k, 3)
      setDisplayed(Math.round(from + (target - from) * ease))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, active])

  return active ? displayed : target
}

/** "every day" -> "Every day" at the start of a sentence. */
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

const CHART_LIGHT_THEME = {
  text: '#6e6e73',
  grid: 'rgba(0, 0, 0, 0.06)',
  fontSize: 11.5
}

export default function PicksPage(): React.JSX.Element {
  const settings = useSettings()
  const { go } = useNav()

  if (!settings) {
    return (
      <Empty
        icon={<Loader2 size={28} className="animate-spin" />}
        title="Loading Quicktron Picks…"
      />
    )
  }

  if (settings.activeLocationId === ALL_LOCATIONS) {
    return (
      <Empty
        icon={<MapPin size={30} strokeWidth={1.6} />}
        title="Choose a location for Quicktron Picks"
      >
        Quicktron Picks shows one warehouse at a time. Pick a location to view its live dashboard.
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {settings.locations.map((loc) => (
            <Button
              key={loc.id}
              icon={<MapPin size={13} />}
              onClick={() => void api.setActiveLocation(loc.id)}
            >
              <span>{loc.name}</span>
              <span className="font-mono text-[11.5px] text-gray-400">
                {picksServerOf(loc) || 'not set up'}
              </span>
            </Button>
          ))}
        </div>
      </Empty>
    )
  }

  const activeLoc = activeLocationOf(settings)
  if (!activeLoc || !picksServerOf(activeLoc)) {
    return (
      <Empty
        icon={<BarChart3 size={30} strokeWidth={1.6} />}
        title={
          activeLoc
            ? `Quicktron Picks is disabled for ${activeLoc.name}`
            : 'Quicktron Picks is disabled'
        }
      >
        In Locations, set this location&apos;s Quicktron Picks dashboard server (for example{' '}
        <span className="font-mono">http://192.168.54.148:7001</span>) or its Central Control (for
        example <span className="font-mono">http://10.0.2.253</span>) to view live picks, Floor
        screen, and Big TV views.
        <div className="mt-3">
          <Button
            variant="primary"
            icon={<SettingsIcon size={13} />}
            onClick={() => go({ page: 'locations', locationId: activeLoc?.id })}
          >
            Set up Quicktron Picks
          </Button>
        </div>
      </Empty>
    )
  }

  return (
    <PicksView
      key={`${activeLoc.id}|${activeLoc.picksSource}|${picksServerOf(activeLoc)}|${activeLoc.picksDaysOff.join()}`}
      location={activeLoc}
      settings={settings}
    />
  )
}

function PicksView({
  location,
  settings
}: {
  location: Location
  settings: Settings
}): React.JSX.Element {
  const locationId = location.id
  const { go } = useNav()

  const [res, setRes] = useState<PicksResult | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  // View state
  const [screen, setScreen] = useState<ScreenMode>('office')
  const [clean, setClean] = useState(false)
  const [cursorHidden, setCursorHidden] = useState(false)
  const [seasonOverride, setSeasonOverride] = useState<PicksSeasonSetting | null>(null)

  // Office dashboard controls
  const [withOff, setWithOff] = useState(false)
  const [dailyPeriod, setDailyPeriod] = useState('last')
  const [hourMonth, setHourMonth] = useState('')
  const [hourDay, setHourDay] = useState('')
  const [cmpDay, setCmpDay] = useState('')
  const [qtExpanded, setQtExpanded] = useState(false)
  const [qtPeriod, setQtPeriod] = useState('last')
  const [qtOpenDay, setQtOpenDay] = useState<string | null>(null)
  const [sbStacked, setSbStacked] = useState(false)

  // Celebrations
  const [party, setParty] = useState<PartyState | null>(null)
  const lastCountRef = useRef<number | null>(null)

  const fetchPicks = useCallback(
    async (resetFirst = false): Promise<void> => {
      if (resetFirst) setRes(null)
      else setRefreshing(true)
      try {
        const r = await api.picksGet(locationId)
        setRes(r)
        setNowMs(Date.now())
      } finally {
        setRefreshing(false)
      }
    },
    [locationId]
  )

  useEffect(() => {
    let cancelled = false
    void api.picksGet(locationId).then((r) => {
      if (cancelled) return
      setRes(r)
      setNowMs(Date.now())
    })
    return () => {
      cancelled = true
    }
  }, [locationId])

  const loading = res === null
  const data = res?.data ?? null
  const refreshSec = useMemo(
    () => Math.max(15, Math.round((data?.reload_minutes || 0.5) * 60)),
    [data?.reload_minutes]
  )

  useAutoRefresh(res?.configured === false ? 0 : refreshSec, () => {
    void fetchPicks(false)
  })

  // Wall clock & stale check every 15s
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 15000)
    return () => clearInterval(id)
  }, [])

  const model = useMemo(() => (data ? computePicksModel(data) : null), [data])

  // Milestone / record celebration check while Floor or Big TV is open
  useEffect(() => {
    if (!data || !model) return
    const shiftEnded = !!data.shift?.ended
    const count = model.todayTotal
    if (screen === 'office' || shiftEnded) {
      lastCountRef.current = count
      saveLastCount(locationId, data.today, count)
      return
    }
    const prev = lastCountRef.current ?? readLastCount(locationId, data.today) ?? count
    lastCountRef.current = count
    saveLastCount(locationId, data.today, count)
    if (count > prev) {
      const passed = Math.floor(count / MILESTONE_STEP) * MILESTONE_STEP
      let nextParty: PartyState | null = null
      if (prev <= model.goal && count > model.goal) {
        nextParty = { count, record: true, goal: model.goal }
      } else if (passed > 0 && prev < passed) {
        nextParty = { count: passed, record: false, goal: model.goal }
      }
      if (nextParty) {
        const timer = setTimeout(() => setParty(nextParty), 0)
        return () => clearTimeout(timer)
      }
    }
    return undefined
  }, [data, model, screen, locationId])

  const closeOverlay = useCallback((): void => {
    setScreen('office')
    setClean(false)
    setCursorHidden(false)
    setParty(null)
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined)
    }
  }, [])

  const openOverlay = useCallback(
    (next: 'floor' | 'tv'): void => {
      if (data && model) {
        const prev = readLastCount(locationId, data.today)
        lastCountRef.current = prev ?? model.todayTotal
      }
      setClean(false)
      setCursorHidden(false)
      setScreen(next)
    },
    [data, model, locationId]
  )

  // Escape exits Floor / Big TV when not in browser fullscreen
  useEffect(() => {
    if (screen === 'office') return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !document.fullscreenElement) closeOverlay()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [screen, closeOverlay])

  // Auto-hide cursor on Floor / Big TV after 4s idle
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const onOverlayMouseMove = useCallback((): void => {
    setCursorHidden(false)
    clearTimeout(idleTimer.current)
    idleTimer.current = setTimeout(() => setCursorHidden(true), 4000)
  }, [])

  useEffect(() => () => clearTimeout(idleTimer.current), [])

  const toggleFullscreen = (): void => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => undefined)
    } else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => undefined)
    }
  }

  const effectiveSeasonSetting = seasonOverride ?? settings.picksSeason
  const season: ActiveSeason = resolveSeason(data, effectiveSeasonSetting)

  if (loading && !data) {
    return (
      <Empty icon={<Loader2 size={28} className="animate-spin" />} title="Loading Quicktron Picks…">
        {location.picksSource === 'central'
          ? 'Counting completed orders in Central Control… The first time, this reads the order history and takes a few seconds.'
          : 'Fetching live inventory and pick counts…'}
      </Empty>
    )
  }

  if (!data || !model) {
    return (
      <Empty icon={<BarChart3 size={30} strokeWidth={1.6} />} title="Can't reach Quicktron Picks">
        <span className="selectable">{res?.error ?? 'No response from the Picks server.'}</span>
        <div className="mt-3 flex justify-center gap-2">
          <Button icon={<RefreshCw size={13} />} onClick={() => void fetchPicks(true)}>
            Retry
          </Button>
          <Button
            icon={<SettingsIcon size={13} />}
            onClick={() => go({ page: 'locations', locationId })}
          >
            Location settings
          </Button>
        </div>
      </Empty>
    )
  }

  const wallClock = new Date(nowMs).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit'
  })
  const genMs = new Date(data.generated_iso).getTime()
  const ageMin = Number.isFinite(genMs) ? Math.round((nowMs - genMs) / 60000) : 0
  const shiftEnded = !!data.shift?.ended
  const stale = ageMin > (data.stale_minutes || 7) && !shiftEnded

  return (
    <div className="qp-root">
      <OfficeDashboard
        data={data}
        model={model}
        res={res!}
        stale={stale}
        ageMin={ageMin}
        shiftEnded={shiftEnded}
        refreshing={refreshing}
        withOff={withOff}
        setWithOff={setWithOff}
        dailyPeriod={dailyPeriod}
        setDailyPeriod={setDailyPeriod}
        hourMonth={hourMonth}
        setHourMonth={setHourMonth}
        hourDay={hourDay}
        setHourDay={setHourDay}
        cmpDay={cmpDay}
        setCmpDay={setCmpDay}
        qtExpanded={qtExpanded}
        setQtExpanded={setQtExpanded}
        qtPeriod={qtPeriod}
        setQtPeriod={setQtPeriod}
        qtOpenDay={qtOpenDay}
        setQtOpenDay={setQtOpenDay}
        sbStacked={sbStacked}
        setSbStacked={setSbStacked}
        onRefresh={() => void fetchPicks(false)}
        onOpenSettings={() => go({ page: 'locations', locationId })}
        onOpenFloor={() => openOverlay('floor')}
        onOpenTV={() => openOverlay('tv')}
      />

      {screen === 'floor' && (
        <FloorOverlay
          data={data}
          model={model}
          season={season}
          seasonSetting={effectiveSeasonSetting}
          onSeasonChange={setSeasonOverride}
          stale={stale}
          ageMin={ageMin}
          shiftEnded={shiftEnded}
          clock={wallClock}
          clean={clean}
          cursorHidden={cursorHidden}
          onToggleClean={() => setClean((c) => !c)}
          onFullscreen={toggleFullscreen}
          onExit={closeOverlay}
          onMouseMove={onOverlayMouseMove}
        />
      )}

      {screen === 'tv' && (
        <BigTvOverlay
          model={model}
          season={season}
          seasonSetting={effectiveSeasonSetting}
          onSeasonChange={setSeasonOverride}
          stale={stale}
          ageMin={ageMin}
          shiftEnded={shiftEnded}
          clock={wallClock}
          clean={clean}
          cursorHidden={cursorHidden}
          onToggleClean={() => setClean((c) => !c)}
          onFullscreen={toggleFullscreen}
          onExit={closeOverlay}
          onMouseMove={onOverlayMouseMove}
        />
      )}

      {screen !== 'office' && (
        <>
          <ChristmasSnowAndSleigh active={season === 'christmas'} shiftEnded={shiftEnded} />
          <SleepOverlay
            wantSleep={shiftEnded}
            data={data}
            todayTotal={model.todayTotal}
            goal={model.goal}
            season={season}
            clock={wallClock}
            onExit={closeOverlay}
          />
          <PickBotParty party={party} season={season} onDone={() => setParty(null)} />
        </>
      )}
    </div>
  )
}

// =====================================================================
// Office View
// =====================================================================

function OfficeDashboard({
  data,
  model,
  res,
  stale,
  ageMin,
  shiftEnded,
  refreshing,
  withOff,
  setWithOff,
  dailyPeriod,
  setDailyPeriod,
  hourMonth,
  setHourMonth,
  hourDay,
  setHourDay,
  cmpDay,
  setCmpDay,
  qtExpanded,
  setQtExpanded,
  qtPeriod,
  setQtPeriod,
  qtOpenDay,
  setQtOpenDay,
  sbStacked,
  setSbStacked,
  onRefresh,
  onOpenSettings,
  onOpenFloor,
  onOpenTV
}: {
  data: PicksData
  model: ReturnType<typeof computePicksModel>
  res: PicksResult
  stale: boolean
  ageMin: number
  shiftEnded: boolean
  refreshing: boolean
  withOff: boolean
  setWithOff: (v: boolean) => void
  dailyPeriod: string
  setDailyPeriod: (v: string) => void
  hourMonth: string
  setHourMonth: (v: string) => void
  hourDay: string
  setHourDay: (v: string) => void
  cmpDay: string
  setCmpDay: (v: string) => void
  qtExpanded: boolean
  setQtExpanded: (v: boolean) => void
  qtPeriod: string
  setQtPeriod: (v: string) => void
  qtOpenDay: string | null
  setQtOpenDay: (v: string | null) => void
  sbStacked: boolean
  setSbStacked: (v: boolean) => void
  onRefresh: () => void
  onOpenSettings: () => void
  onOpenFloor: () => void
  onOpenTV: () => void
}): React.JSX.Element {
  const {
    today,
    t,
    avgDays,
    todayTotal,
    dailyRows,
    yesterday,
    avg,
    goal,
    shiftStart,
    shiftEnd,
    isOff,
    workDaysText,
    offDaysText
  } = model
  const workDays = cap(workDaysText)
  const inv = data.inv
  const invOk = inv.ok !== false
  const central = res.source === 'central'

  // ---- Daily chart & table
  const dailyPeriods = useMemo(
    () =>
      periodOptions(
        dailyRows.map((r) => r[0]),
        true,
        avgDays
      ),
    [dailyRows, avgDays]
  )
  const effDailyPer = dailyPeriods.some(([v]) => v === dailyPeriod) ? dailyPeriod : 'last'
  const filteredDaily = useMemo(
    () =>
      dailyRows.filter(
        ([d]) => inPeriod(d, effDailyPer, today, avgDays) && (withOff || !isOff(d) || d === today)
      ),
    [dailyRows, effDailyPer, today, avgDays, withOff, isOff]
  )
  const tableDaily = useMemo(
    () => dailyRows.filter(([d]) => inPeriod(d, effDailyPer, today, avgDays)).reverse(),
    [dailyRows, effDailyPer, today, avgDays]
  )
  const selPickDays = filteredDaily.filter(([d, v]) => d !== today && !isOff(d) && v > 0)
  const perLbl =
    effDailyPer === 'last'
      ? `Last ${avgDays} days`
      : effDailyPer === 'all'
        ? 'All days'
        : monthName(effDailyPer)
  const manyDaily = filteredDaily.length > 45
  const dailyLabels = filteredDaily.map(([d]) =>
    d === today ? 'Today' : `${withOff || manyDaily ? '' : `${DOW[dayOf(d)]} `}${shortDay(d)}`
  )
  const dailyColors = filteredDaily.map(([d]) =>
    d === today ? '#5856d6' : isOff(d) ? '#c7c7eb' : '#5856d6'
  )

  // ---- Hourly chart & comparison
  const allHourDays = useMemo(() => {
    const keys = Object.keys(data.hourly)
      .filter((d) => d === today || (d < today && sum(data.hourly[d]) > 0))
      .sort()
      .reverse()
    if (!keys.includes(today)) keys.unshift(today)
    return keys
  }, [data.hourly, today])

  const hourMonths = useMemo(
    () => periodOptions(allHourDays, false, avgDays),
    [allHourDays, avgDays]
  )
  const effHourMonth = hourMonths.some(([v]) => v === hourMonth) ? hourMonth : monthOf(today)
  const daysInMonth = useMemo(
    () => allHourDays.filter((d) => monthOf(d) === effHourMonth),
    [allHourDays, effHourMonth]
  )
  const effHourDay = daysInMonth.includes(hourDay) ? hourDay : (daysInMonth[0] ?? today)
  const otherDays = useMemo(
    () => allHourDays.filter((d) => d !== effHourDay),
    [allHourDays, effHourDay]
  )
  const effCmpDay = otherDays.includes(cmpDay) ? cmpDay : ''

  const dayOptLabel = (d: string): string =>
    d === today ? 'Today (live)' : `${DOW[dayOf(d)]} ${shortDay(d)}`
  const dayShortLbl = (d: string): string =>
    d === today ? 'Today' : `${DOW[dayOf(d)]} ${shortDay(d)}`

  const dIsLive = effHourDay === today
  const cIsLive = effCmpDay === today
  const hArr = dIsLive ? model.todayHrs : (data.hourly[effHourDay] ?? Array<number>(24).fill(0))
  const chArr = effCmpDay
    ? cIsLive
      ? model.todayHrs
      : (data.hourly[effCmpDay] ?? Array<number>(24).fill(0))
    : null
  const rawMain = data.hourly[effHourDay] ?? Array<number>(24).fill(0)
  const rawCmp = effCmpDay ? (data.hourly[effCmpDay] ?? Array<number>(24).fill(0)) : null
  const fullHour = rawMain.map((v, i) => (v || 0) + (rawCmp ? rawCmp[i] || 0 : 0))
  const nzHours = fullHour.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0)
  const hrA = Math.max(0, Math.min(nzHours[0] ?? 7, shiftStart) - 1)
  const hrB = Math.min(23, Math.max(nzHours[nzHours.length - 1] ?? 21, shiftEnd) + 1)

  const mainVals = hArr.map((v) => v || 0)
  const mainTotal = sum(mainVals)
  const peakHr = mainVals.indexOf(Math.max(...mainVals))
  const cmpVals = chArr ? chArr.map((v) => v || 0) : null
  const cmpTotal = cmpVals ? sum(cmpVals) : 0

  // ---- Work in the system
  const wRows = useMemo(() => getWorkRows(data), [data])
  const wTot = useMemo(() => getWorkTotals(wRows), [wRows])
  const workOk = !!data.work?.ok

  // ---- Quicktron shelf & bin table
  const allQtDays = useMemo(
    () =>
      Object.keys(data.qt ?? {})
        .filter((d) => d <= today)
        .sort(),
    [data.qt, today]
  )
  const qtPeriods = useMemo(() => periodOptions(allQtDays, true, avgDays), [allQtDays, avgDays])
  const effQtPer = qtPeriods.some(([v]) => v === qtPeriod) ? qtPeriod : 'last'
  const qtRows = useMemo(() => {
    return allQtDays
      .filter((d) => inPeriod(d, effQtPer, today, avgDays))
      .map((d): [string, number, number] => {
        const q = data.qt[d]
        const s = d === today ? sum(liveHours(q.shelf, t)) : sum(q.shelf)
        const b = d === today ? sum(liveHours(q.bin, t)) : sum(q.bin)
        return [d, s, b]
      })
      .filter(([, s, b]) => s + b > 0)
  }, [allQtDays, effQtPer, today, avgDays, data.qt, t])

  const qtMax = Math.max(1, ...qtRows.map(([, s, b]) => s + b))
  const qtWorkRows = qtRows.filter(([d]) => d !== today && !isOff(d))
  const qtWorkShelf = sum(qtWorkRows.map((r) => r[1]))
  const qtWorkBin = sum(qtWorkRows.map((r) => r[2]))

  const sInfo = data.shift ?? { ended: false }

  return (
    <div className="qp-wrap selectable">
      {res.cached && res.error && (
        <div className="qp-stale">
          <span>
            ⚠ Offline snapshot ({data.generated}) — {res.error}
          </span>
          <span className="qp-head-actions">
            <button type="button" className="qp-icon-btn" onClick={onRefresh}>
              Retry
            </button>
            <button type="button" className="qp-icon-btn" onClick={onOpenSettings}>
              Settings
            </button>
          </span>
        </div>
      )}

      {stale && !res.cached && (
        <div className="qp-stale">
          <span>
            ⚠ Data last updated {clockText(t)} ({ageMin} min ago). Check the scheduled task on the
            server.
          </span>
        </div>
      )}

      <header className="qp-header">
        <div>
          <h1>{central ? 'Quicktron Picks' : 'Quicktron Inventory & Picks'}</h1>
          <p className="qp-sub">
            {central
              ? `Completed orders from Quicktron Central Control (${res.server})`
              : 'Completed Quicktron picks from R4, and SKUs on shelves (ZoneArea_926) and in bins (ZoneArea_285)'}
          </p>
          <p className="qp-note" style={{ margin: '4px 0 0' }}>
            Data as of <b>{data.generated}</b> · updates itself every{' '}
            <span>{reloadText(data.reload_minutes)}</span>
            <span>{srcText(data.count_src)}</span>
          </p>
        </div>
        <div className="qp-head-actions">
          <button
            type="button"
            className="qp-icon-btn"
            disabled={refreshing}
            onClick={onRefresh}
            title="Refresh live numbers now"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            Refresh
          </button>
          <button
            type="button"
            className="qp-floor-open"
            onClick={onOpenFloor}
            title="Full-screen view for the pick floor TV"
          >
            ▶ Floor screen
          </button>
          <button
            type="button"
            className="qp-floor-open"
            onClick={onOpenTV}
            title="Big TV: total picks, this hour, pace and picks by hour only"
          >
            ▶ Big TV
          </button>
        </div>
      </header>

      {shiftEnded && (
        <div className="qp-shift-bar ended" role="status">
          <span>
            {sInfo.auto ? (
              <>
                ⏹ <b>Shift ended automatically at {sInfo.at}</b> (no new pick for {sInfo.idle}{' '}
                minutes) — the TVs show the day&apos;s total and no database is being asked. It
                checks Quicktron every {sInfo.every || 10} minutes and goes back to normal by itself
                as soon as a pick comes in.
              </>
            ) : (
              <>
                ⏹ <b>Shift ended at {sInfo.at}</b> — the TVs show the day&apos;s total and no
                database is being asked. From <b>{sInfo.check_from || '5:00 AM'}</b> it checks
                Quicktron every {sInfo.every || 10} minutes and goes back to normal by itself when
                picking starts.
              </>
            )}
          </span>
        </div>
      )}

      {/* 5 Summary Tiles */}
      <section className="qp-tiles">
        {!central && (
          <>
            <div className="qp-tile">
              <span className="k">
                <i className="qp-sw" style={{ background: 'var(--shelf)' }} />
                SKUs on shelves
              </span>
              <span className="v">{invOk ? fmt(inv.shelf) : '–'}</span>
              <span className="d">
                {invOk
                  ? `${fmt(inv.shelf_only)} only on shelves · ${fmt(inv.both)} also in bins`
                  : 'Inventory still loading (database slow) — retrying'}
              </span>
            </div>
            <div className="qp-tile">
              <span className="k">
                <i className="qp-sw" style={{ background: 'var(--bin)' }} />
                SKUs in bins
              </span>
              <span className="v">{invOk ? fmt(inv.bin) : '–'}</span>
              <span className="d">
                {invOk ? `${fmt(inv.bin_only)} only in bins` : 'Inventory still loading'}
              </span>
            </div>
          </>
        )}
        <div className="qp-tile">
          <span className="k">
            <i className="qp-sw" style={{ background: 'var(--picks)' }} />
            Picks today so far
          </span>
          <span className="v">{fmt(todayTotal)}</span>
          <span className="d">
            {DOW[dayOf(today)]} {shortDay(today)} · at {clockText(t)} · record {fmt(goal)}
          </span>
        </div>
        <div className="qp-tile">
          <span className="k">
            <i className="qp-sw" style={{ background: 'var(--picks)' }} />
            Picks yesterday
          </span>
          <span className="v">{fmt(yesterday[1])}</span>
          <span className="d">
            {DOW[dayOf(yesterday[0])]} {shortDay(yesterday[0])}
            {isOff(yesterday[0])
              ? ' (not a picking day)'
              : ` · ${yesterday[1] >= avg.avg ? '+' : ''}${pct(yesterday[1] - avg.avg, avg.avg, 0)} vs average`}
          </span>
        </div>
        <div className="qp-tile">
          <span className="k">
            <i className="qp-sw" style={{ background: 'var(--picks)' }} />
            Avg per picking day
          </span>
          <span className="v">{fmt(Math.round(avg.avg))}</span>
          <span className="d">
            {workDays}, last {avgDays} days, {avg.n} picking days (closed days left out)
          </span>
        </div>
      </section>

      {/* Card 1: Picks completed per day */}
      <article className="qp-card">
        <div className="qp-head-row">
          <div>
            <h2>Picks completed per day</h2>
            <p className="qp-note">
              {central
                ? 'Completed orders in Central Control.'
                : 'Completed Quicktron pick tasks in R4.'}{' '}
              {offDaysText &&
                (withOff ? `${offDaysText} shown lighter. ` : `${workDays} picking days only. `)}
              Dashed line: {workDays} average of the last {avgDays} days ({fmt(Math.round(avg.avg))}
              ).
              {selPickDays.length > 0 && (
                <>
                  {' '}
                  <b>{perLbl}:</b> {fmt(sum(filteredDaily.map((r) => r[1])))} picks ·{' '}
                  {fmt(Math.round(sum(selPickDays.map((r) => r[1])) / selPickDays.length))} per
                  picking day · best {fmt(Math.max(...filteredDaily.map((r) => r[1])))}
                </>
              )}
            </p>
          </div>
          <div className="qp-controls">
            {offDaysText && (
              <label className="qp-check">
                <input
                  type="checkbox"
                  checked={withOff}
                  onChange={(e) => setWithOff(e.target.checked)}
                />
                Include {offDaysText}
              </label>
            )}
            <label className="qp-ctl">
              Show
              <select value={effDailyPer} onChange={(e) => setDailyPeriod(e.target.value)}>
                {dailyPeriods.map(([v, lbl]) => (
                  <option key={v} value={v}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className="qp-chart tall">
          <PicksChart
            labels={dailyLabels}
            series={[
              {
                label: 'Picks',
                values: filteredDaily.map((r) => r[1]),
                color: dailyColors,
                maxBarThickness: 34,
                topRadius: 3
              }
            ]}
            refLine={{
              label: `${workDays} average`,
              values: filteredDaily.map(() => Math.round(avg.avg)),
              color: '#86868b',
              width: 1.5,
              dash: [5, 4]
            }}
            theme={CHART_LIGHT_THEME}
            ariaLabel="Completed picks per day"
            tooltipTitle={(i) => {
              const d = filteredDaily[i]?.[0] ?? ''
              return `${DOW[dayOf(d)]} ${d}${d === today ? ' (today, so far)' : ''}`
            }}
            tooltipLines={(i) => [
              { color: dailyColors[i], text: `${fmt(filteredDaily[i]?.[1] ?? 0)} picks` }
            ]}
          />
        </div>
        <details>
          <summary>Show table</summary>
          <div className="qp-tbl">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Day</th>
                  <th>Picks</th>
                </tr>
              </thead>
              <tbody>
                {tableDaily.map(([d, v]) => (
                  <tr key={d} className={d === today ? 'live' : isOff(d) ? 'off' : ''}>
                    <td>{d}</td>
                    <td>
                      {DOW[dayOf(d)]}
                      {d === today ? ' (today, so far)' : ''}
                    </td>
                    <td>{fmt(v)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </article>

      {/* Card 2: Picks by hour */}
      <article className="qp-card">
        <div className="qp-head-row">
          <div>
            <h2>Picks by hour</h2>
            <p className="qp-note">
              {central
                ? 'Completed orders per hour, from Central Control.'
                : 'Completed pick tasks per hour, from R4. Today: R4 is checked every hour and new Quicktron picks are added in between.'}{' '}
              Pick a second day in &ldquo;Compare with&rdquo; to see two days side by side.
            </p>
          </div>
          <div className="qp-controls">
            <label className="qp-ctl">
              Month
              <select
                value={effHourMonth}
                onChange={(e) => {
                  setHourMonth(e.target.value)
                  setHourDay('')
                }}
              >
                {hourMonths.map(([v, lbl]) => (
                  <option key={v} value={v}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
            <label className="qp-ctl">
              <i className="qp-sw" style={{ background: 'var(--picks)' }} />
              Day
              <select value={effHourDay} onChange={(e) => setHourDay(e.target.value)}>
                {daysInMonth.map((d) => (
                  <option key={d} value={d}>
                    {dayOptLabel(d)}
                  </option>
                ))}
              </select>
            </label>
            <label className="qp-ctl">
              <i className="qp-sw" style={{ background: 'var(--compare)' }} />
              Compare with
              <select value={effCmpDay} onChange={(e) => setCmpDay(e.target.value)}>
                <option value="">None</option>
                {monthsIn(otherDays).map((m) => (
                  <optgroup key={m} label={monthName(m)}>
                    {otherDays
                      .filter((d) => monthOf(d) === m)
                      .map((d) => (
                        <option key={d} value={d}>
                          {dayOptLabel(d)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {effCmpDay && (
              <button
                type="button"
                className="qp-cmp-clear"
                title="Stop comparing"
                onClick={() => {
                  setCmpDay('')
                  setHourMonth(monthOf(today))
                  setHourDay(today)
                }}
              >
                ✕ Cancel compare
              </button>
            )}
          </div>
        </div>

        <div className="qp-day-sum">
          {!effCmpDay ? (
            <>
              <span>
                Total <b>{fmt(mainTotal)}</b>
                {dIsLive ? ` so far (${clockText(t)})` : ''}
              </span>
              {mainTotal > 0 && (
                <span>
                  Busiest hour <b>{HOURS[peakHr]}</b> ({fmt(mainVals[peakHr])})
                </span>
              )}
            </>
          ) : (
            <>
              <span>
                <i className="qp-sw" style={{ background: 'var(--picks)' }} />{' '}
                {dayShortLbl(effHourDay)} <b>{fmt(mainTotal)}</b>
                {dIsLive ? ' so far' : ''}
              </span>
              <span>
                <i className="qp-sw" style={{ background: 'var(--compare)' }} />{' '}
                {dayShortLbl(effCmpDay)} <b>{fmt(cmpTotal)}</b>
                {cIsLive ? ' so far' : ''}
              </span>
              {dIsLive !== cIsLive && cmpVals ? (
                (() => {
                  const upTo = Math.floor(t)
                  const pastArr = dIsLive ? cmpVals : mainVals
                  const nowArr = dIsLive ? mainVals : cmpVals
                  const pastBy = sum(pastArr.slice(0, upTo + 1))
                  const nowBy = sum(nowArr.slice(0, upTo + 1))
                  const df = nowBy - pastBy
                  const other = dayShortLbl(dIsLive ? effCmpDay : effHourDay)
                  return (
                    <span>
                      By {hourLabel(upTo + 1)}: today {fmt(nowBy)} vs {fmt(pastBy)} →{' '}
                      {df === 0 ? (
                        <b>level with {other}</b>
                      ) : (
                        <>
                          <b className={df > 0 ? 'up' : 'down'}>
                            {fmt(Math.abs(df))} {df > 0 ? 'ahead of' : 'behind'}
                          </b>{' '}
                          {other} ({df > 0 ? '+' : ''}
                          {pct(df, pastBy, 1)})
                        </>
                      )}
                    </span>
                  )
                })()
              ) : (
                <span>
                  Difference{' '}
                  {(() => {
                    const df = mainTotal - cmpTotal
                    return (
                      <>
                        <b className={df > 0 ? 'up' : df < 0 ? 'down' : ''}>
                          {df > 0 ? '+' : ''}
                          {fmt(df)}
                        </b>{' '}
                        ({cmpTotal ? `${df > 0 ? '+' : ''}${pct(df, cmpTotal, 1)}` : '–'})
                      </>
                    )
                  })()}
                </span>
              )}
            </>
          )}
        </div>

        <div className="qp-chart">
          <PicksChart
            labels={HOURS.slice(hrA, hrB + 1)}
            series={
              effCmpDay && chArr
                ? [
                    {
                      label: dayShortLbl(effHourDay),
                      values: hArr.slice(hrA, hrB + 1),
                      color: '#5856d6',
                      maxBarThickness: 16,
                      topRadius: 4
                    },
                    {
                      label: dayShortLbl(effCmpDay),
                      values: chArr.slice(hrA, hrB + 1),
                      color: '#00a396',
                      maxBarThickness: 16,
                      topRadius: 4
                    }
                  ]
                : [
                    {
                      label: dayShortLbl(effHourDay),
                      values: hArr.slice(hrA, hrB + 1),
                      color: '#5856d6',
                      maxBarThickness: 28,
                      topRadius: 4
                    }
                  ]
            }
            legend={!!effCmpDay}
            theme={CHART_LIGHT_THEME}
            ariaLabel="Picks per hour for the selected day"
            tooltipLines={(i) => {
              const v1 = hArr[hrA + i] || 0
              if (!effCmpDay || !chArr) {
                return [{ color: '#5856d6', text: `${dayShortLbl(effHourDay)}: ${fmt(v1)} picks` }]
              }
              const v2 = chArr[hrA + i] || 0
              return [
                { color: '#5856d6', text: `${dayShortLbl(effHourDay)}: ${fmt(v1)} picks` },
                { color: '#00a396', text: `${dayShortLbl(effCmpDay)}: ${fmt(v2)} picks` }
              ]
            }}
            tooltipFooter={
              effCmpDay && chArr
                ? (i) => {
                    const df = (hArr[hrA + i] || 0) - (chArr[hrA + i] || 0)
                    return `Difference: ${df > 0 ? '+' : ''}${fmt(df)}`
                  }
                : undefined
            }
          />
        </div>
      </article>

      {/* Card 3: Work in the system */}
      <article className="qp-card">
        <h2>Work in the system</h2>
        <p className="qp-note">
          {central
            ? 'Right now, from Central Control: orders waiting to be picked or being picked, and orders picked but not delivered yet (Finished). Updates every minute.'
            : 'Right now, from Quicktron: pick lines in orders that are still WORKING, by order type (mix / bin / shelf). Updates every 2 minutes.'}
        </p>
        <div className="qp-day-sum">
          {!workOk ? (
            <span>
              Not available right now ({central ? 'Central Control' : 'the Quicktron query'} did not
              answer). It tries again every {central ? 'minute' : '2 minutes'}.
            </span>
          ) : (
            <>
              <span>
                Still to pick <b>{fmt(wTot.todo)}</b>
              </span>
              <span>
                Picked today <b>{fmt(todayTotal)}</b>
              </span>
              <span>
                Today&apos;s total when all open work is picked <b>{fmt(todayTotal + wTot.todo)}</b>
              </span>
            </>
          )}
        </div>
        {workOk && (
          <div className="qp-tbl full">
            <table className="num2">
              <thead>
                <tr>
                  <th>Order type</th>
                  <th>Orders open</th>
                  <th>Still to pick</th>
                  <th>Finished</th>
                </tr>
              </thead>
              <tbody>
                {wRows.map((r) => (
                  <tr key={r.cat}>
                    <td>{workName(r.cat)}</td>
                    <td>{fmt(r.open_orders)}</td>
                    <td>
                      <b>{fmt(r.waiting + r.working)}</b>
                    </td>
                    <td>{fmt(r.complete)}</td>
                  </tr>
                ))}
              </tbody>
              {wRows.length > 1 && (
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td>{fmt(wTot.open_orders)}</td>
                    <td>
                      <b>{fmt(wTot.todo)}</b>
                    </td>
                    <td>{fmt(wTot.complete)}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </article>

      {/* Expandable Shelf & Bin picks per day (the dashboard server only) */}
      {allQtDays.length > 0 && (
        <button
          type="button"
          className="qp-qt-btn"
          aria-expanded={qtExpanded}
          onClick={() => setQtExpanded(!qtExpanded)}
        >
          <span aria-hidden="true">{qtExpanded ? '▾' : '▸'}</span>
          <span>{qtExpanded ? 'Hide shelf & bin picks' : 'Show shelf & bin picks'}</span>
        </button>
      )}

      {qtExpanded && allQtDays.length > 0 && (
        <article className="qp-card">
          <div className="qp-head-row">
            <h2>Shelf &amp; bin picks per day</h2>
            <label className="qp-ctl">
              Show
              <select
                value={effQtPer}
                onChange={(e) => {
                  setQtPeriod(e.target.value)
                  setQtOpenDay(null)
                }}
              >
                {qtPeriods.map(([v, lbl]) => (
                  <option key={v} value={v}>
                    {lbl}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="qp-note">
            From Quicktron (picking_work_detail by zone). Quicktron counts pick lines, so its daily
            total can differ slightly from R4&apos;s task count.
          </p>
          <p className="qp-qt-hint">👆 Click a day to see its hourly shelf &amp; bin picks</p>
          <div className="qp-tbl full">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Day</th>
                  <th>Shelf picks</th>
                  <th>Bin picks</th>
                  <th>Total</th>
                  <th>Shelf %</th>
                  <th style={{ textAlign: 'left' }}>Shelf / bin</th>
                </tr>
              </thead>
              <tbody>
                {[...qtRows].reverse().map(([d, s, b]) => {
                  const tot = s + b
                  const w = (140 * tot) / qtMax
                  const isOpen = qtOpenDay === d
                  return (
                    <Fragment key={d}>
                      <tr
                        className={`qt-row ${d === today ? 'live' : isOff(d) ? 'off' : ''}${isOpen ? ' open' : ''}`}
                        tabIndex={0}
                        role="button"
                        aria-expanded={isOpen}
                        title="Click to see hourly shelf / bin picks"
                        onClick={() => setQtOpenDay(isOpen ? null : d)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            setQtOpenDay(isOpen ? null : d)
                          }
                        }}
                      >
                        <td>
                          <span className="qp-chev" aria-hidden="true">
                            {isOpen ? '▾' : '▸'}
                          </span>
                          {d}
                        </td>
                        <td>
                          {DOW[dayOf(d)]}
                          {d === today ? ' (today, so far)' : ''}
                        </td>
                        <td>{fmt(s)}</td>
                        <td>{fmt(b)}</td>
                        <td>{fmt(tot)}</td>
                        <td>{pct(s, tot, 0)}</td>
                        <td style={{ textAlign: 'left' }}>
                          <span
                            className="qp-bar"
                            style={{
                              width: `${((w * s) / tot).toFixed(1)}px`,
                              background: 'var(--shelf)'
                            }}
                          />
                          <span
                            className="qp-bar"
                            style={{
                              width: `${((w * b) / tot).toFixed(1)}px`,
                              background: 'var(--bin)',
                              marginLeft: 1
                            }}
                          />
                        </td>
                      </tr>
                      {isOpen && (
                        <ShelfBinDetailRow
                          day={d}
                          data={data}
                          model={model}
                          stacked={sbStacked}
                          onStacked={setSbStacked}
                        />
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>{workDays} total</td>
                  <td>{qtWorkRows.length} days</td>
                  <td>{fmt(qtWorkShelf)}</td>
                  <td>{fmt(qtWorkBin)}</td>
                  <td>{fmt(qtWorkShelf + qtWorkBin)}</td>
                  <td>{pct(qtWorkShelf, qtWorkShelf + qtWorkBin, 0)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </article>
      )}
    </div>
  )
}

function ShelfBinDetailRow({
  day,
  data,
  model,
  stacked,
  onStacked
}: {
  day: string
  data: PicksData
  model: ReturnType<typeof computePicksModel>
  stacked: boolean
  onStacked: (v: boolean) => void
}): React.JSX.Element {
  const { today, t, shiftStart, shiftEnd } = model
  const live = day === today
  const empty24 = Array<number>(24).fill(0)
  const q = data.qt[day] ?? { shelf: empty24, bin: empty24 }
  const sh = live ? liveHours(q.shelf, t) : [...q.shelf]
  const bn = live ? liveHours(q.bin, t) : [...q.bin]
  const totRaw = q.shelf.map((v, i) => (v || 0) + (q.bin[i] || 0))
  const nz = totRaw.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0)
  const a = Math.max(0, Math.min(nz[0] ?? 7, shiftStart) - 1)
  const b = Math.min(23, Math.max(nz[nz.length - 1] ?? 21, shiftEnd) + 1)

  const sSum = sum(sh)
  const bSum = sum(bn)
  const all = sSum + bSum
  const both = sh.map((v, i) => (v || 0) + (bn[i] || 0))
  const peak = both.indexOf(Math.max(...both))

  return (
    <tr className="qt-detail">
      <td colSpan={7}>
        <div className="qp-detail-in">
          <div className="qp-head-row">
            <div className="qp-day-sum" style={{ margin: 0 }}>
              <span>
                <b>
                  {DOW[dayOf(day)]} {shortDay(day)}
                </b>
                {live ? ' (today, so far)' : ''} by hour
              </span>
              <span>
                <i className="qp-sw" style={{ background: 'var(--shelf)' }} /> Shelves{' '}
                <b>{fmt(sSum)}</b>
              </span>
              <span>
                <i className="qp-sw" style={{ background: 'var(--bin)' }} /> Bins <b>{fmt(bSum)}</b>
              </span>
              {all > 0 && (
                <span>
                  Busiest hour <b>{HOURS[peak]}</b> ({fmt(both[peak])})
                </span>
              )}
            </div>
            <div className="qp-seg" role="group" aria-label="Bar layout">
              <button type="button" aria-pressed={!stacked} onClick={() => onStacked(false)}>
                Side by side
              </button>
              <button type="button" aria-pressed={stacked} onClick={() => onStacked(true)}>
                Stacked
              </button>
            </div>
          </div>
          <div className="qp-chart">
            <PicksChart
              labels={HOURS.slice(a, b + 1)}
              series={[
                {
                  label: 'Shelves',
                  values: sh.slice(a, b + 1),
                  color: '#f56c00',
                  maxBarThickness: stacked ? 28 : 16,
                  topRadius: stacked ? 0 : 4
                },
                {
                  label: 'Bins',
                  values: bn.slice(a, b + 1),
                  color: '#007aff',
                  maxBarThickness: stacked ? 28 : 16,
                  topRadius: stacked ? 0 : 4
                }
              ]}
              stacked={stacked}
              legend
              theme={CHART_LIGHT_THEME}
              ariaLabel={`Shelf and bin picks per hour on ${day}`}
              tooltipLines={(i) => [
                { color: '#f56c00', text: `Shelves: ${fmt(sh[a + i] || 0)}` },
                { color: '#007aff', text: `Bins: ${fmt(bn[a + i] || 0)}` }
              ]}
              tooltipFooter={(i) => {
                const sv = sh[a + i] || 0
                const bv = bn[a + i] || 0
                const tt = sv + bv
                return tt ? `Total: ${fmt(tt)} · shelves ${pct(sv, tt, 0)}` : ''
              }}
            />
          </div>
        </div>
      </td>
    </tr>
  )
}

// =====================================================================
// Floor TV Overlay
// =====================================================================

function FloorOverlay({
  data,
  model,
  season,
  seasonSetting,
  onSeasonChange,
  stale,
  ageMin,
  shiftEnded,
  clock,
  clean,
  cursorHidden,
  onToggleClean,
  onFullscreen,
  onExit,
  onMouseMove
}: {
  data: PicksData
  model: ReturnType<typeof computePicksModel>
  season: ActiveSeason
  seasonSetting: PicksSeasonSetting
  onSeasonChange: (s: PicksSeasonSetting) => void
  stale: boolean
  ageMin: number
  shiftEnded: boolean
  clock: string
  clean: boolean
  cursorHidden: boolean
  onToggleClean: () => void
  onFullscreen: () => void
  onExit: () => void
  onMouseMove: () => void
}): React.JSX.Element {
  const {
    today,
    t,
    todayHrs,
    todayTotal: count,
    goal,
    planHour,
    shiftStart,
    shiftEnd,
    planAt
  } = model
  const animatedCount = useAnimatedCount(count, true)
  const plan = Math.round(planAt(t))
  const diff = count - plan
  const dayOver = t >= shiftEnd + 1
  const scaleMax = Math.max(goal * 1.06, count * 1.03)
  const mood = buddyMood(count, goal, dayOver, t, shiftStart, plan)

  const h = Math.min(23, Math.floor(t >= 24 ? 23 : t))
  const curH = dayOver ? todayHrs.reduce<number>((m, v, i) => (v && v > 0 ? i : m), shiftEnd) : h
  const hv = todayHrs[curH] || 0
  const ht = planHour[curH] || 0
  const hourDone = dayOver || curH < Math.floor(t)

  const left = Math.max(0, goal + 1 - count)
  const hoursLeft = Math.max(0, shiftEnd + 1 - t)
  const need = left > 0 && hoursLeft > 0.05 ? Math.ceil(left / hoursLeft) : 0
  const frac = planAt(t) / goal
  const proj = frac >= 0.12 && !dayOver ? Math.round(count / frac) : 0

  // Floor hourly chart data
  const a = Math.max(0, shiftStart)
  const b = Math.min(23, shiftEnd)
  const floorLabels: string[] = []
  const floorBars: (number | null)[] = []
  const floorColors: string[] = []
  const floorTargets: number[] = []
  const nowHr = Math.floor(t)
  for (let hr = a; hr <= b; hr++) {
    floorLabels.push(hourLabel(hr))
    const v = todayHrs[hr]
    floorBars.push(v)
    floorColors.push(
      v === null
        ? 'transparent'
        : hr === nowHr && t < shiftEnd + 1
          ? '#8f84ff'
          : v >= planHour[hr]
            ? '#34d27b'
            : '#ffb547'
    )
    floorTargets.push(planHour[hr])
  }

  const wRows = getWorkRows(data)
  const wTot = getWorkTotals(wRows)
  const workOk = !!data.work?.ok
  const wMax = Math.max(1, ...wRows.map((r) => r.waiting + r.working + r.complete))

  const fall = season === 'fall'
  const xmas = season === 'christmas'
  const chartFs = Math.max(12, Math.min(18, Math.round(window.innerWidth / 90)))

  return (
    <section
      className={`floor${clean ? ' clean' : ''}${fall ? ' fall' : ''}${xmas ? ' xmas' : ''}`}
      style={{ cursor: cursorHidden ? 'none' : undefined }}
      aria-label="Floor screen"
      onMouseMove={onMouseMove}
    >
      <ChristmasLights active={xmas} />
      <FallLeaves active={fall} />

      <div className="f-top">
        <div className="f-title">
          Quicktron picks{' '}
          <span>
            · {DOW[dayOf(today)]} {shortDay(today)}
          </span>
          {fall && (
            <b className="fl-tag" aria-hidden="true">
              🍂 Happy Fall
            </b>
          )}
          {xmas && (
            <b className="xm-tag" aria-hidden="true">
              🎄 Merry Christmas
            </b>
          )}
        </div>
        <div className="f-ctrl">
          {(stale || shiftEnded) && (
            <span className="f-stale">
              {shiftEnded ? '⏹ Shift ended · final numbers' : `⚠ Data ${ageMin} min old`}
            </span>
          )}
          <span className="f-asof">data as of {clockText(t)}</span>
          <span className="f-clock">{clock}</span>
          <select
            className="hideable"
            aria-label="Seasonal theme"
            value={seasonSetting}
            onChange={(e) => onSeasonChange(e.target.value as PicksSeasonSetting)}
          >
            <option value="server">Theme: Auto</option>
            <option value="none">Theme: Classic</option>
            <option value="fall">Theme: Fall 🍂</option>
            <option value="christmas">Theme: Christmas 🎄</option>
          </select>
          <button
            type="button"
            className="clean-btn"
            title="Hide the buttons for a clean TV view"
            onClick={onToggleClean}
          >
            {clean ? 'Show buttons' : 'Hide buttons'}
          </button>
          <button type="button" className="hideable" onClick={onFullscreen}>
            ⛶ Full screen
          </button>
          <button type="button" className="hideable" onClick={onExit}>
            ✕ Exit
          </button>
        </div>
      </div>

      <div className="f-hero">
        <div className="f-panel f-main">
          <div className="f-label">Picks today</div>
          <div className="f-count-row">
            <div className="f-count">{fmt(animatedCount)}</div>
            <div className="f-goal">
              {count > goal ? (
                <>
                  🏆 beat the old record <b>{fmt(goal)}</b>
                </>
              ) : (
                <>
                  to beat the record <b>{fmt(goal)}</b>
                </>
              )}
            </div>
          </div>

          <div className="f-bar">
            <div
              className={`f-fill${count > goal ? ' done' : ''}`}
              style={{ width: `${Math.min(100, (100 * count) / scaleMax)}%` }}
            />
            {!dayOver && (
              <div className="f-plan-mark" style={{ left: `${(100 * plan) / scaleMax}%` }} />
            )}
          </div>

          <div className="f-ticks">
            {MILESTONES.filter(
              (m) => m < goal * 0.97 || (m > goal * 1.03 && m < scaleMax * 0.97)
            ).map((m) => (
              <span
                key={m}
                className={count >= m ? 'hit' : ''}
                style={{ left: `${(100 * m) / scaleMax}%` }}
              >
                {fmt(m)}
              </span>
            ))}
            <span className="rec" style={{ left: `${(100 * goal) / scaleMax}%` }}>
              🏆 {fmt(goal)}
            </span>
          </div>

          <FloorPaceStatus
            count={count}
            goal={goal}
            plan={plan}
            diff={diff}
            dayOver={dayOver}
            t={t}
            shiftStart={shiftStart}
          />

          {fall && <FallGourds />}
          <PaceBuddy
            mood={mood}
            info={{ count, diff, need, proj, goal }}
            season={season}
            variant="floor"
          />
        </div>

        <div className="f-side">
          <div className="f-panel f-stat">
            {fall && <FallBranch />}
            <div className="f-label">
              {dayOver ? 'Last hour' : 'This hour'} · {hourLabel(curH)}–{hourLabel(curH + 1)}
            </div>
            <div className={`v ${ht && hv >= ht ? 'fg' : hourDone && ht ? 'fw' : ''}`}>
              {fmt(hv)}
              {ht > 0 && <small>/ {fmt(ht)}</small>}
            </div>
            <div className="d">
              {!ht
                ? 'Outside the usual picking hours'
                : hv >= ht
                  ? 'Hour target beaten 💪'
                  : hourDone
                    ? `${fmt(ht - hv)} under the hour target`
                    : `${fmt(ht - hv)} more to beat this hour's target`}
            </div>
          </div>

          <div className="f-panel f-stat">
            {fall && <FallLatte />}
            <div className="f-label">Needed per hour to beat the record</div>
            <div className={`v${!left ? ' fy' : ''}`}>
              {!left ? '✓' : hoursLeft <= 0.05 ? '–' : fmt(Math.ceil(left / hoursLeft))}
            </div>
            <div className="d">
              {!left
                ? 'Record beaten — every pick now adds to it'
                : hoursLeft <= 0.05
                  ? 'Shift over'
                  : `${fmt(left)} picks to go · ${hoursLeft.toFixed(1)} h of shift left`}
            </div>
          </div>

          <div className="f-panel f-stat">
            {fall && <FallHarvest />}
            <div className="f-label">On pace for</div>
            <div
              className={`v ${
                frac >= 0.12 && !dayOver
                  ? proj > goal
                    ? 'fg'
                    : ''
                  : dayOver && count > goal
                    ? 'fy'
                    : ''
              }`}
            >
              {frac >= 0.12 && !dayOver ? fmt(proj) : dayOver ? fmt(count) : '–'}
            </div>
            <div className="d">
              {frac >= 0.12 && !dayOver
                ? count > goal
                  ? 'New record already set — this is where today can finish'
                  : proj > goal
                    ? `Keep this up and it's a new record (+${fmt(proj - goal)})`
                    : `${fmt(goal + 1 - proj)} short of a record at this pace`
                : dayOver
                  ? 'Final count for the day'
                  : 'Shown once the morning picks are in'}
            </div>
          </div>
        </div>
      </div>

      <div className="f-charts">
        <div className="f-panel">
          <div>
            <div className="f-label">Picks by hour</div>
            <div className="f-legend">
              <span>
                <i style={{ background: 'var(--f-good)' }} />
                Hour target met
              </span>
              <span>
                <i style={{ background: 'var(--f-warn)' }} />
                Below hour target
              </span>
              <span>
                <i style={{ background: 'var(--f-pick)' }} />
                Current hour
              </span>
              <span>
                <i className="line" />
                Hour target
              </span>
            </div>
          </div>
          <div className="f-chart">
            <PicksChart
              labels={floorLabels}
              series={[
                {
                  label: 'Picks',
                  values: floorBars,
                  color: floorColors,
                  maxBarThickness: 64,
                  topRadius: 6
                }
              ]}
              refLine={{
                label: 'Hour target',
                values: floorTargets,
                color: '#6a7186',
                width: 3,
                dash: [8, 6],
                stepped: true
              }}
              suggestedMax={Math.max(...planHour) * 1.25}
              snowCaps={xmas}
              theme={{
                text: '#9aa1b2',
                grid: '#232836',
                fontSize: chartFs
              }}
              ariaLabel="Picks per hour against hour targets"
              tooltipLines={(i) => [
                { color: floorColors[i], text: `Picks: ${fmt(floorBars[i] || 0)}` },
                { color: '#6a7186', text: `Hour target: ${fmt(floorTargets[i] || 0)}` }
              ]}
            />
          </div>
        </div>

        <div className="f-panel f-work">
          <div className="f-label">
            Station work to be completed{' '}
            <span className="fw-live">
              {workOk ? `· ${fmt(wTot.open_orders)} orders open` : ''}
            </span>
          </div>
          <div className="fw-body">
            {!workOk ? (
              <div className="fw-na">
                Open work not available right now — trying again in 2 minutes
              </div>
            ) : (
              <>
                <div className="fw-big">
                  <div className="todo">
                    <b>{fmt(wTot.todo)}</b>
                    <span>still to pick</span>
                  </div>
                  <div className="done">
                    <b>{fmt(count)}</b>
                    <span>picked today</span>
                  </div>
                  <div className="tot">
                    <b>{fmt(count + wTot.todo)}</b>
                    <span>total for today</span>
                  </div>
                </div>
                <div className="fw-rows">
                  {wRows.map((r) => {
                    const leftWork = r.waiting + r.working
                    return (
                      <div key={r.cat} className={`fw-row${leftWork ? '' : ' zero'}`}>
                        <div className="nm">{workName(r.cat)}</div>
                        <div className="bar">
                          <i
                            className="w"
                            style={{ width: `${((100 * leftWork) / wMax).toFixed(1)}%` }}
                          />
                          <i
                            className="c"
                            style={{ width: `${((100 * r.complete) / wMax).toFixed(1)}%` }}
                          />
                        </div>
                        <div className="num">
                          <b>{fmt(leftWork)}</b>
                          <small>{fmt(r.open_orders)} orders</small>
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div className="fw-legend">
                  <span>
                    <i style={{ background: 'var(--f-warn)' }} />
                    Still to pick
                  </span>
                  <span>
                    <i style={{ background: 'var(--f-good)', opacity: 0.55 }} />
                    Already picked in these orders
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

function FloorPaceStatus({
  count,
  goal,
  plan,
  diff,
  dayOver,
  t,
  shiftStart
}: {
  count: number
  goal: number
  plan: number
  diff: number
  dayOver: boolean
  t: number
  shiftStart: number
}): React.JSX.Element {
  if (count > goal) {
    return (
      <div className="f-status goal">
        🏆 New record!{' '}
        <small>
          +{fmt(count - goal)} over {fmt(goal)}
        </small>
      </div>
    )
  }
  if (dayOver) {
    return (
      <div className="f-status behind">
        {count === goal ? (
          <>
            Tied the record! <small>one more pick next time</small>
          </>
        ) : (
          <>
            {fmt(goal - count)} short of the record <small>great effort — go again tomorrow</small>
          </>
        )}
      </div>
    )
  }
  if (t < shiftStart + 0.25) {
    return (
      <div className="f-status pace">
        Shift starting <small>let&apos;s go!</small>
      </div>
    )
  }
  if (diff >= plan * 0.03) {
    return (
      <div className="f-status ahead">
        ▲ Ahead of record pace <small>+{fmt(diff)} picks</small>
      </div>
    )
  }
  if (diff > -plan * 0.03) {
    return (
      <div className="f-status pace">
        ● On record pace{' '}
        <small>
          {diff >= 0 ? '+' : ''}
          {fmt(diff)} vs plan
        </small>
      </div>
    )
  }
  return (
    <div className="f-status behind">
      ▼ Behind record pace <small>{fmt(diff)} picks — push!</small>
    </div>
  )
}

// =====================================================================
// Big 85" TV Overlay
// =====================================================================

function BigTvOverlay({
  model,
  season,
  seasonSetting,
  onSeasonChange,
  stale,
  ageMin,
  shiftEnded,
  clock,
  clean,
  cursorHidden,
  onToggleClean,
  onFullscreen,
  onExit,
  onMouseMove
}: {
  model: ReturnType<typeof computePicksModel>
  season: ActiveSeason
  seasonSetting: PicksSeasonSetting
  onSeasonChange: (s: PicksSeasonSetting) => void
  stale: boolean
  ageMin: number
  shiftEnded: boolean
  clock: string
  clean: boolean
  cursorHidden: boolean
  onToggleClean: () => void
  onFullscreen: () => void
  onExit: () => void
  onMouseMove: () => void
}): React.JSX.Element {
  const {
    today,
    t,
    todayHrs,
    todayTotal: count,
    goal,
    planHour,
    shiftStart,
    shiftEnd,
    planAt
  } = model
  const animatedCount = useAnimatedCount(count, true)
  const countRef = useRef<HTMLDivElement>(null)
  const hourValRef = useRef<HTMLDivElement>(null)
  const paceValRef = useRef<HTMLDivElement>(null)

  const plan = Math.round(planAt(t))
  const diff = count - plan
  const dayOver = t >= shiftEnd + 1
  const mood = buddyMood(count, goal, dayOver, t, shiftStart, plan)

  const h = Math.min(23, Math.floor(t >= 24 ? 23 : t))
  const curH = dayOver ? todayHrs.reduce<number>((m, v, i) => (v && v > 0 ? i : m), shiftEnd) : h
  const hv = todayHrs[curH] || 0
  const ht = planHour[curH] || 0
  const hourDone = dayOver || curH < Math.floor(t)

  const left = Math.max(0, goal + 1 - count)
  const hoursLeft = Math.max(0, shiftEnd + 1 - t)
  const need = left > 0 && hoursLeft > 0.05 ? Math.ceil(left / hoursLeft) : 0
  const frac = planAt(t) / goal
  const proj = frac >= 0.12 && !dayOver ? Math.round(count / frac) : 0
  const sign = (v: number): string => `${v >= 0 ? '+' : '−'}${fmt(Math.abs(v))}`

  let paceCls: 'goal' | 'pace' | 'ahead' | 'behind'
  let paceVal: string
  let paceSub: React.ReactNode
  if (count > goal) {
    paceCls = 'goal'
    paceVal = `🏆 ${fmt(proj || count)}`
    paceSub = (
      <>
        {proj ? 'New record!' : 'New record! Final count'} · <b>+{fmt(count - goal)}</b> over the
        old record
      </>
    )
  } else if (dayOver) {
    paceCls = count === goal ? 'pace' : 'behind'
    paceVal = fmt(count)
    paceSub =
      count === goal ? (
        'Final count · tied the record'
      ) : (
        <>
          Final count · <b>{fmt(goal - count)}</b> short of the record
        </>
      )
  } else if (t < shiftStart + 0.25) {
    paceCls = 'pace'
    paceVal = 'Starting'
    paceSub = "Shift starting — let's go!"
  } else if (!proj) {
    paceCls = 'pace'
    paceVal = '–'
    paceSub = 'Shown once the morning picks are in'
  } else if (diff >= plan * 0.03) {
    paceCls = 'ahead'
    paceVal = `▲ ${fmt(proj)}`
    paceSub = (
      <>
        Ahead of record pace · <b>{sign(diff)}</b> picks
      </>
    )
  } else if (diff > -plan * 0.03) {
    paceCls = 'pace'
    paceVal = `● ${fmt(proj)}`
    paceSub = (
      <>
        On record pace · <b>{sign(diff)}</b> picks
      </>
    )
  } else {
    paceCls = 'behind'
    paceVal = `▼ ${fmt(proj)}`
    paceSub = (
      <>
        Behind record pace
        {need > 0 && (
          <>
            {' '}
            · need <b>{fmt(need)}</b> an hour
          </>
        )}
      </>
    )
  }

  // Shrink big numbers only if they overflow their panel (e.g. 10,000+ picks)
  useLayoutEffect(() => {
    const fit = (): void => {
      for (const el of [countRef.current, hourValRef.current, paceValRef.current]) {
        if (!el || !el.parentElement) continue
        const box = el.parentElement
        const cs = getComputedStyle(box)
        el.style.fontSize = ''
        const room = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
        if (el.scrollWidth > room && room > 0) {
          const curFs = parseFloat(getComputedStyle(el).fontSize)
          el.style.fontSize = `${((curFs * room) / el.scrollWidth) * 0.97}px`
        }
      }
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [animatedCount, hv, ht, paceVal])

  // TV chart data
  const a = Math.max(0, shiftStart)
  const b = Math.min(23, shiftEnd)
  const tvLabels: string[] = []
  const tvBars: (number | null)[] = []
  const tvColors: string[] = []
  const tvTargets: number[] = []
  const nowHr = Math.floor(t)
  for (let hr = a; hr <= b; hr++) {
    tvLabels.push(hourLabel(hr))
    const v = todayHrs[hr]
    tvBars.push(v)
    tvColors.push(
      v === null
        ? 'transparent'
        : hr === nowHr && t < shiftEnd + 1
          ? '#8f84ff'
          : v >= planHour[hr]
            ? '#34d27b'
            : '#ffb547'
    )
    tvTargets.push(planHour[hr])
  }
  const tvTop = Math.max(1, ...planHour, ...tvBars.map((v) => v || 0)) * 1.24
  const fs = Math.round(Math.max(13, Math.min(40, window.innerHeight / 46)))
  const xmas = season === 'christmas'

  return (
    <section
      className={`tv${clean ? ' clean' : ''}${xmas ? ' xmas' : ''}`}
      style={{ cursor: cursorHidden ? 'none' : undefined }}
      aria-label="Big TV screen"
      onMouseMove={onMouseMove}
    >
      <ChristmasLights active={xmas} />

      <div className="tv-top">
        <div className="tv-title">
          Quicktron picks{' '}
          <span>
            · {DOW[dayOf(today)]} {shortDay(today)}
          </span>
          {xmas && (
            <b className="xm-tag" aria-hidden="true">
              🎄 Merry Christmas
            </b>
          )}
        </div>
        <div className="f-ctrl">
          {(stale || shiftEnded) && (
            <span className="f-stale">
              {shiftEnded ? '⏹ Shift ended · final numbers' : `⚠ Data ${ageMin} min old`}
            </span>
          )}
          <span className="f-asof">data as of {clockText(t)}</span>
          <span className="tv-clock">{clock}</span>
          <select
            className="hideable"
            aria-label="Seasonal theme"
            value={seasonSetting}
            onChange={(e) => onSeasonChange(e.target.value as PicksSeasonSetting)}
          >
            <option value="server">Theme: Auto</option>
            <option value="none">Theme: Classic</option>
            <option value="christmas">Theme: Christmas 🎄</option>
          </select>
          <button
            type="button"
            className="clean-btn"
            title="Hide the buttons for a clean TV view"
            onClick={onToggleClean}
          >
            {clean ? 'Show buttons' : 'Hide buttons'}
          </button>
          <button type="button" className="hideable" onClick={onFullscreen}>
            ⛶ Full screen
          </button>
          <button type="button" className="hideable" onClick={onExit}>
            ✕ Exit
          </button>
        </div>
      </div>

      <div className="tv-hero">
        <div className="f-panel tv-total">
          <div className="tv-total-main">
            <div className="tv-label">Total picks today</div>
            <div ref={countRef} className={`tv-count${count > goal ? ' rec' : ''}`}>
              {fmt(animatedCount)}
            </div>
            <div className="tv-rec">
              {count > goal ? (
                <>
                  🏆 Old record <b>{fmt(goal)}</b>
                </>
              ) : (
                <>
                  Record to beat <b>{fmt(goal)}</b>
                </>
              )}
            </div>
          </div>
          <PaceBuddy
            mood={mood}
            info={{ count, diff, need, proj, goal }}
            season={season}
            variant="tv"
          />
        </div>

        <div className="tv-side">
          <div className="f-panel tv-stat">
            <div className="tv-label">
              {dayOver ? 'Last hour' : 'This hour'} · {hourLabel(curH)}–{hourLabel(curH + 1)}
            </div>
            <div
              ref={hourValRef}
              className={`tv-v ${ht && hv >= ht ? 'good' : hourDone && ht ? 'warn' : ''}`}
            >
              {fmt(hv)}
              {ht > 0 && <small>/ {fmt(ht)}</small>}
            </div>
            <div className="tv-sub">
              {!ht
                ? 'Outside the usual picking hours'
                : hv >= ht
                  ? 'Hour target beaten 💪'
                  : hourDone
                    ? `${fmt(ht - hv)} under the hour target`
                    : `${fmt(ht - hv)} more to hit this hour's target`}
            </div>
          </div>

          <div className={`f-panel tv-stat tv-pace ${paceCls}`}>
            <div className="tv-label">On pace to finish</div>
            <div ref={paceValRef} className="tv-v">
              {paceVal}
            </div>
            <div className="tv-sub">{paceSub}</div>
          </div>
        </div>
      </div>

      <div className="f-panel tv-chartp">
        <div className="tv-chead">
          <div className="tv-label">Picks by hour</div>
          <div className="tv-legend">
            <span>
              <i style={{ background: 'var(--f-good)' }} />
              Hour target met
            </span>
            <span>
              <i style={{ background: 'var(--f-warn)' }} />
              Below target
            </span>
            <span>
              <i style={{ background: 'var(--f-pick)' }} />
              This hour
            </span>
            <span>
              <i className="line" />
              Hour target
            </span>
          </div>
        </div>
        <div className="tv-chart">
          <PicksChart
            labels={tvLabels}
            series={[
              {
                label: 'Picks',
                values: tvBars,
                color: tvColors,
                maxBarThickness: 140,
                topRadius: Math.round(fs / 3)
              }
            ]}
            refLine={{
              label: 'Hour target',
              values: tvTargets,
              color: '#6a7186',
              width: Math.max(3, Math.round(fs / 7)),
              dash: [Math.round(fs / 2), Math.round(fs / 2.6)],
              stepped: true
            }}
            suggestedMax={tvTop}
            barTopLabels={{
              fontSize: Math.round(fs * 1.25),
              color: '#f5f6f8',
              liftForSnow: xmas
            }}
            snowCaps={xmas}
            interactive={false}
            theme={{
              text: '#9aa1b2',
              grid: '#232836',
              fontSize: fs,
              yFontSize: Math.round(fs * 0.8),
              xBold: true,
              maxYTicks: 5
            }}
            ariaLabel="Picks per hour against hour targets"
          />
        </div>
      </div>
    </section>
  )
}
