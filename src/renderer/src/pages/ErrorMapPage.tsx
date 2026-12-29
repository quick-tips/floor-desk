import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronRight, Info, Loader2, RefreshCw } from "lucide-react";
import { findSpots, indexMap, locate, type MapIndex, positionOf, seemsOtherMap } from "../../../shared/errorMap";
import type { Bounds, PathMap } from "../../../shared/pathMap";
import type { VosErrorMap, VosMapError, VosMapRobot } from "../../../shared/types";
import { epochOfWall, wallMsOf } from "../../../shared/vos";
import CodeFilter, { type CodeCount } from "../components/CodeFilter";
import ErrorMapCanvas from "../components/ErrorMapCanvas";
import FloorMapSource from "../components/FloorMapSource";
import { usePaneWidth } from "../components/PaneResizer";
import RobotFilters from "../components/RobotFilters";
import SpotDetails from "../components/SpotDetails";
import SpotList from "../components/SpotList";
import { Button, Empty } from "../components/ui";
import VosNeeded from "../components/VosNeeded";
import { WindowControls } from "../components/WindowControls";
import { cx, inputSmall } from "../lib/cls";
import { LANDMARK, type OpenSpot } from "../lib/drawErrorMap";
import {
  mapViews,
  needErrors,
  needFloorMap,
  readErrors,
  readFloorMap,
  sameServer,
  setErrorMapPrefs,
  useErrorMapPrefs,
  useFloorMap,
  useMapErrors
} from "../lib/errorMapStore";
import { timeAgo } from "../lib/format";
import { activeLocationOf, useAutoRefresh, useSettings } from "../lib/hooks";
import { countBy, type MapSpot, type PlacedError, placeName, pointType, robotName } from "../lib/mapSpots";
import { robotFilter } from "../lib/robotFilter";
import { largestRadius, type SpotScale, spotScale } from "../lib/spotScale";
import { LONG_SPANS, reachesNow } from "../lib/window";
import { t, tp } from "../lib/i18n";

/** Errors this close together (mm) make one spot; 0: every point is one of its own. */
const RADII = [0, 500, 1000, 2000, 5000]

/** What is open beside the map instead of a spot: the errors that have no place on it. */
const NO_POSITION = '#none'
const OFF_MAP = '#off'

/** An error with its place on the map; null when it has none: `off` when it lies outside the map. */
type LocatedError = VosMapError & { place: PlacedError['place'] | null; off: boolean }

const isPlaced = (e: LocatedError): e is LocatedError & PlacedError => e.place !== null

function locateAll(data: VosErrorMap, index: MapIndex | null): LocatedError[] {
  return data.errors.map((e) => {
    const p = positionOf(e.fault)
    const place = p && locate(index, p.x, p.y)
    return { ...e, place, off: !!p && !place }
  })
}

/** What the robot filters know a robot by: robots can share a VIN, not their VOS number too. */
const robotId = ({ robot }: VosMapRobot): string => `${robot.vin}|${robot.no ?? robot.ip ?? ''}`

/** The part of the floor the errors are on, for when there is no floor map. */
function boundsOf(errors: PlacedError[]): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const { place: p } of errors) {
    b.minX = Math.min(b.minX, p.x)
    b.minY = Math.min(b.minY, p.y)
    b.maxX = Math.max(b.maxX, p.x)
    b.maxY = Math.max(b.maxY, p.y)
  }
  return errors.length ? b : { minX: 0, minY: 0, maxX: 10e3, maxY: 10e3 }
}

/** What the map shows of a spot close up. */
function closeUpOf(spot: MapSpot, map: PathMap | null): OpenSpot {
  const dots = spot.errors.flatMap((e) => positionOf(e.fault) ?? [])
  const far = dots.reduce((mm, d) => Math.max(mm, Math.hypot(d.x - spot.x, d.y - spot.y)), 0)
  return {
    dots,
    reach: far + 150,
    places: spot.places.flatMap(({ place: p, count }) => {
      const code = p.fromPoint ? undefined : map?.points[p.point]?.code
      // between points, only a place with several errors is worth a word
      if (!code && count < 2) return []
      return { x: p.x, y: p.y, code: code ?? '', label: `${code ?? ''} ×${count}`.trim() }
    })
  }
}

/**
 * Error map: where on the floor the robots' errors happened, grouped into spots, the worst ones
 * first, so one knows where to go and look. As VOS's Spatial Distribution (Fault Analysis), on the
 * map the robots themselves drive by.
 */
export default function ErrorMapPage(): React.JSX.Element {
  const settings = useSettings()
  const loc = activeLocationOf(settings)
  if (!settings) {
    return <Empty icon={<Loader2 size={28} className="animate-spin" />} title={t('Loading…')} />
  }
  if (!loc?.vosServer.trim()) {
    return (
      <VosNeeded
        settings={settings}
        chooseTitle={t('Choose a location for the error map')}
        choose={t('Each site has its own floor. Pick the location whose floor you want to see.')}
        connect={t(
          "Connect VOS (Vehicle Operation Suit) in Locations to see where on the floor this site's robots have their errors."
        )}
      />
    )
  }
  return <ErrorMap key={loc.id} locationId={loc.id} server={loc.vosServer.trim()} />
}

function ErrorMap({
  locationId,
  server
}: {
  locationId: string
  server: string
}): React.JSX.Element {
  const prefs = useErrorMapPrefs(locationId)
  const { data, reading, error } = useMapErrors(locationId)
  const { floor, reading: floorReading, error: floorError } = useFloorMap(locationId)
  const [now, setNow] = useState(() => wallMsOf(new Date()))
  const [, redraw] = useState(0)
  const [hovered, setHovered] = useState<string | null>(null)
  const [focus, setFocus] = useState<{ x: number; y: number; close: boolean } | null>(null)
  const panel = usePaneWidth('error-map-spots', { def: 330, min: 270, max: 560 }, 'left')
  const mapBox = useRef<HTMLDivElement>(null)
  const [maxRadius, setMaxRadius] = useState(() => largestRadius(Infinity, Infinity))

  const { span, pick, codes, radius, selected } = prefs
  const end = prefs.end ?? now
  const from = epochOfWall(end - span)
  const to = epochOfWall(end)

  useEffect(() => {
    sameServer(locationId, server)
    void needFloorMap(locationId)
  }, [locationId, server])
  useEffect(() => needErrors(locationId, from, to), [locationId, server, from, to])

  // how long ago the errors were read, and happened, stays right while the page is left open
  useAutoRefresh(60, () => redraw((n) => n + 1))

  useEffect(() => {
    const el = mapBox.current
    if (!el) return
    const ro = new ResizeObserver(([{ contentRect: r }]) =>
      setMaxRadius(largestRadius(r.width, r.height))
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const setEnd = (at: number): void => {
    setNow(wallMsOf(new Date()))
    setErrorMapPrefs(locationId, { end: reachesNow(at) ? null : at })
  }
  /** Reads the window again: everything (`fresh`), or only what didn't come in just before. */
  const read = (fresh: boolean): void => {
    const present = wallMsOf(new Date())
    setNow(present)
    const until = prefs.end ?? present
    readErrors(locationId, epochOfWall(until - span), epochOfWall(until), fresh)
  }

  // the errors with their places, then the ones the filters leave, then their spots
  const index = useMemo(() => (floor ? indexMap(floor.map) : null), [floor])
  const located = useMemo(() => (data ? locateAll(data, index) : []), [data, index])
  const ids = useMemo(() => (data?.robots ?? []).map(robotId), [data])
  const filter = useMemo(
    () =>
      robotFilter(
        (data?.robots ?? []).map((r, i) => ({
          id: ids[i],
          ip: r.robot.ip,
          code: r.robot.code ?? (r.robot.ip ? undefined : r.robot.vin),
          kind: r.kind,
          type: r.type,
          subType: r.subType
        })),
        pick
      ),
    [data, ids, pick]
  )
  const ofRobots = useMemo(() => {
    const wanted = filter.id
      ? new Set([filter.id])
      : filter.narrowed
        ? new Set(filter.matching.map((r) => r.id))
        : null
    return located.filter(
      (e) => e.at >= from && e.at <= to && (!wanted || wanted.has(ids[e.robot]))
    )
  }, [located, ids, filter, from, to])
  const codeCounts = useMemo(
    (): CodeCount[] =>
      countBy(
        ofRobots.flatMap((e) => [e.fault.code, ...e.related]),
        (code) => code
      ).map(({ key, count }) => ({ code: key, desc: data?.codes[key] ?? '', count })),
    [ofRobots, data]
  )
  const errors = useMemo(
    () =>
      codes.length
        ? ofRobots.filter((e) => [e.fault.code, ...e.related].some((c) => codes.includes(c)))
        : ofRobots,
    [ofRobots, codes]
  )
  const placed = useMemo(() => errors.filter(isPlaced), [errors])
  const spots = useMemo(() => findSpots(placed, radius), [placed, radius])

  const map = floor?.map ?? null
  // without a floor map, the floor is where any of the errors are, whatever the filters
  const bounds = useMemo(() => map?.bounds ?? boundsOf(located.filter(isPlaced)), [map, located])
  const scale = useMemo(
    () => spotScale(spots[0]?.errors.length ?? 0, maxRadius),
    [spots, maxRadius]
  )
  const marks = useMemo(
    () =>
      spots.map((s) => ({
        key: s.key,
        x: s.x,
        y: s.y,
        count: s.errors.length,
        label: placeName(map, s.places[0].place)
      })),
    [spots, map]
  )

  // the open spot is the one its place is in now: other filters can make it part of another spot
  const spot = useMemo(
    () => spots.find((s) => s.places.some((p) => p.place.key === selected)) ?? null,
    [spots, selected]
  )
  const open = useMemo(() => (spot ? closeUpOf(spot, map) : null), [spot, map])
  const unplaced = useMemo(
    () => ({
      none: errors.filter((e) => !e.place && !e.off),
      off: errors.filter((e) => e.off)
    }),
    [errors]
  )
  const otherMap = useMemo(() => {
    if (!index) return false
    const on = ofRobots.filter(isPlaced)
    const off = ofRobots.filter((e) => e.off).length
    return !!seemsOtherMap(on.map((e) => e.place)) || (off >= 10 && off > on.length)
  }, [ofRobots, index])

  const select = useCallback(
    (key: string | null) => setErrorMapPrefs(locationId, { selected: key }),
    [locationId]
  )
  const openFromList = (s: MapSpot): void => {
    select(s.key)
    setHovered(null)
    setFocus({ x: s.x, y: s.y, close: false })
  }
  const keepView = useCallback(
    (v: Parameters<typeof mapViews.set>[1] | undefined) => {
      if (v) mapViews.set(locationId, v)
      else mapViews.delete(locationId)
    },
    [locationId]
  )

  const spotTip = (key: string): React.ReactNode => {
    const s = spots.find((x) => x.key === key)
    if (!s || !data) return null
    const point = map?.points[s.places[0].place.point]
    const top = countBy(s.errors, (e) => e.fault.code)
    const robots = new Set(s.errors.map((e) => e.robot)).size
    return (
      <>
        <div className="font-semibold text-gray-900">
          {tp(s.errors.length, '{n} error', '{n} errors')}
          <span className="font-normal text-gray-500">
            {' '}
            · {tp(robots, '{n} robot', '{n} robots')}
          </span>
        </div>
        <div className="text-[11.5px] text-gray-500">
          <span className="font-mono">{placeName(map, s.places[0].place)}</span>
          {point && pointType(point.type) && ` · ${pointType(point.type)}`}
        </div>
        <ul className="mt-1 space-y-0.5 text-[11.5px]">
          {top.slice(0, 3).map(({ key: code, count }) => (
            <li key={code} className="flex gap-1.5">
              <span className="font-medium tabular-nums">{count}</span>
              <span className="shrink-0 font-mono">{code || t('(no code)')}</span>
              <span className="truncate text-gray-500">{data.codes[code]}</span>
            </li>
          ))}
          {top.length > 3 && (
            <li className="text-gray-500">
              {tp(top.length - 3, '{n} other code', '{n} other codes')}
            </li>
          )}
        </ul>
      </>
    )
  }
  const pointTip = (i: number): React.ReactNode => {
    const p = map?.points[i]
    if (!p) return null
    return (
      <>
        <span className="font-mono font-medium text-gray-900">{p.code}</span>
        <span className="text-gray-500">
          {[p.name, pointType(p.type), p.barCode && t('QR {qr}', { qr: p.barCode })]
            .filter(Boolean)
            .map((x) => ` · ${x}`)}
        </span>
      </>
    )
  }

  const list = selected === NO_POSITION ? unplaced.none : selected === OFF_MAP ? unplaced.off : []
  const details =
    data && spot ? (
      <SpotDetails
        key={spot.key}
        spot={spot}
        title={placeName(map, spot.places[0].place)}
        errors={spot.errors}
        map={map}
        data={data}
        locationId={locationId}
        onBack={() => select(null)}
        onZoom={() => setFocus({ x: spot.x, y: spot.y, close: true })}
      />
    ) : data && list.length > 0 ? (
      <SpotDetails
        key={selected}
        spot={null}
        title={selected === OFF_MAP ? t('Outside this map') : t('Without a position')}
        errors={list}
        map={map}
        data={data}
        locationId={locationId}
        onBack={() => select(null)}
      />
    ) : null

  return (
    <div className="flex h-full flex-col bg-white">
      <header className="app-drag flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-black/[0.08] bg-white/90 px-4 py-2.5 backdrop-blur-xl">
        <div className="min-w-0">
          <h1 className="text-[14.5px] font-semibold tracking-[-0.015em] text-gray-900">
            {t('Error map')}
          </h1>
          <div className="text-[11.5px] text-gray-500">
            {t(
              "Where on the floor robots' errors happened, as VOS's Fault Analysis → Spatial Distribution"
            )}
          </div>
        </div>
        <div className="flex-1" />
        {data && !reading && (
          <span className="text-[11.5px] text-gray-500">
            {t('Read {time}', { time: timeAgo(new Date(data.readAt).toISOString()) })}
          </span>
        )}
        <Button
          size="sm"
          disabled={!!reading}
          icon={<RefreshCw size={13} className={reading ? 'animate-spin' : ''} />}
          onClick={() => read(true)}
        >
          {t('Refresh')}
        </Button>
      </header>

      <div className="flex flex-wrap items-center gap-2 border-b border-black/[0.07] bg-canvas/60 px-4 py-2">
        <WindowControls
          span={span}
          end={end}
          now={now}
          spans={LONG_SPANS}
          onSpan={(s) => setErrorMapPrefs(locationId, { span: s })}
          onEnd={setEnd}
        />
        <RobotFilters
          filter={filter}
          pick={pick}
          onPick={(p) => setErrorMapPrefs(locationId, { pick: p })}
        />
        <CodeFilter
          codes={codeCounts}
          picked={codes}
          onPick={(c) => setErrorMapPrefs(locationId, { codes: c })}
        />
        <select
          className={inputSmall}
          value={radius}
          title={t('Errors this close together count as one spot')}
          onChange={(e) => setErrorMapPrefs(locationId, { radius: Number(e.target.value) })}
        >
          {RADII.map((r) => (
            <option key={r} value={r}>
              {r ? t('Group within {n} m', { n: r / 1000 }) : t("Don't group")}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <Note tone="red">
          {t("The robots' errors could not be read: {error}", { error })}{' '}
          <NoteButton onClick={() => read(false)}>{t('Retry')}</NoteButton>
        </Note>
      )}
      {data && data.failed.length > 0 && !reading && (
        <Note tone="amber">
          <span
            title={data.failed
              .map((f) => `${robotName(data.robots[f.robot])}: ${f.error}`)
              .join('\n')}
          >
            {tp(
              data.failed.length,
              "{n} robot's errors could not be read and are missing here.",
              "{n} robots' errors could not be read and are missing here."
            )}
          </span>{' '}
          <NoteButton onClick={() => read(false)}>{t('Retry')}</NoteButton>
        </Note>
      )}
      {data && data.truncated.length > 0 && (
        <Note tone="amber">
          {t(
            'These robots have more errors than the app reads, so their oldest in this window are missing: {robots}.',
            { robots: data.truncated.map((i) => robotName(data.robots[i])).join(', ') }
          )}
        </Note>
      )}
      {otherMap && (
        <Note tone="amber">
          {t(
            "Many of these errors are beside this map's roads or outside it: it may be another floor's map. Take the map from a robot of that floor, at the top left of the map."
          )}
        </Note>
      )}

      <div className="flex min-h-0 flex-1">
        <div ref={mapBox} className="relative min-w-0 flex-1">
          <ErrorMapCanvas
            index={index}
            bounds={bounds}
            marks={marks}
            scale={scale}
            selected={spot?.key ?? null}
            hovered={hovered}
            open={open}
            focus={focus}
            dim={!!reading && !!data}
            label={t('Floor map with {n} spots, listed beside it', { n: spots.length })}
            initialView={mapViews.get(locationId)}
            onView={keepView}
            onSelect={select}
            onHover={setHovered}
            spotTip={spotTip}
            pointTip={pointTip}
          >
            <FloorMapSource
              floor={floor}
              reading={floorReading}
              error={floorError}
              robots={data?.robots ?? []}
              onRead={(ip) => void readFloorMap(locationId, ip)}
            />
            {/* beside the scale bar, which is part of the map */}
            <div className="pointer-events-none absolute bottom-3 left-3 flex max-w-[calc(100%-180px)] flex-col items-start gap-2">
              {reading && data && (
                <div className="mac-popover rounded-full bg-white/95 px-3 py-1.5 text-[12px] text-gray-700">
                  <Progress {...reading} />
                </div>
              )}
              <Legend scale={scale} landmarks={!!map} />
            </div>
            {reading && !data && (
              <Center>
                <div className="w-56">
                  <Progress {...reading} />
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-brand-500/15">
                    <div
                      className="h-full rounded-full bg-brand-500 transition-[width]"
                      style={{
                        width: `${reading.all ? (reading.done / reading.all) * 100 : 0}%`
                      }}
                    />
                  </div>
                </div>
              </Center>
            )}
            {!reading && data && errors.length === 0 && (
              <Center>
                {located.length
                  ? t('No errors in this window with these filters.')
                  : t('VOS recorded no errors in this window.')}
              </Center>
            )}
          </ErrorMapCanvas>
        </div>

        <aside
          style={{ width: panel.width }}
          className="relative flex min-h-0 shrink-0 flex-col border-l border-black/[0.08] bg-canvas"
        >
          {/* the list stays under an open spot: going back finds it scrolled as it was */}
          <div className="flex min-h-0 flex-1 flex-col" inert={!!details}>
            <div className="border-b border-black/[0.07] px-3.5 py-3">
              <h2 className="text-[13px] font-semibold text-gray-900">{t('Worst spots')}</h2>
              <p className="mt-0.5 min-h-4 text-[11.5px] text-gray-500 tabular-nums">
                {data
                  ? t('{n} errors at {m} spots', { n: placed.length, m: spots.length })
                  : reading && t('Loading…')}
              </p>
            </div>
            <div
              className={cx(
                'min-h-0 flex-1 overflow-y-auto p-1.5 transition-opacity',
                reading && data && 'opacity-55'
              )}
            >
              {data && (
                <SpotList
                  spots={spots}
                  map={map}
                  data={data}
                  scale={scale}
                  hovered={hovered}
                  onHover={setHovered}
                  onOpen={openFromList}
                />
              )}
            </div>
            {(unplaced.none.length > 0 || unplaced.off.length > 0) && (
              <div className="space-y-0.5 border-t border-black/[0.07] px-1.5 py-2">
                {unplaced.none.length > 0 && (
                  <NotShown onOpen={() => select(NO_POSITION)}>
                    {tp(
                      unplaced.none.length,
                      '{n} error without a position',
                      '{n} errors without a position'
                    )}
                  </NotShown>
                )}
                {unplaced.off.length > 0 && (
                  <NotShown onOpen={() => select(OFF_MAP)}>
                    {tp(
                      unplaced.off.length,
                      '{n} error outside this map',
                      '{n} errors outside this map'
                    )}
                  </NotShown>
                )}
              </div>
            )}
          </div>
          {details && (
            <div className="absolute inset-0 z-10 flex flex-col bg-canvas">{details}</div>
          )}
          {panel.handle}
        </aside>
      </div>
    </div>
  )
}

function Note({
  tone,
  children
}: {
  tone: 'red' | 'amber'
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cx(
        'selectable flex gap-1.5 border-b px-4 py-2 text-[12px] leading-snug',
        tone === 'red'
          ? 'border-red-500/20 bg-red-500/[0.06] text-red-700'
          : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-800'
      )}
    >
      {tone === 'red' ? (
        <AlertTriangle size={13} className="mt-px shrink-0" />
      ) : (
        <Info size={13} className="mt-px shrink-0" />
      )}
      <span>{children}</span>
    </div>
  )
}

function NoteButton({
  onClick,
  children
}: {
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button type="button" className="font-semibold underline underline-offset-2" onClick={onClick}>
      {children}
    </button>
  )
}

/** Errors that are not on the map: how many, and the way to them. */
function NotShown({
  onOpen,
  children
}: {
  onOpen: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2 py-1 text-left text-[11.5px] text-gray-600 transition-colors hover:bg-black/[0.045] hover:text-gray-900"
    >
      {children}
      <ChevronRight size={12} className="shrink-0 text-gray-400" />
    </button>
  )
}

function Center({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
      <div className="mac-popover rounded-[10px] bg-white/95 px-4 py-3 text-[12.5px] text-gray-700">
        {children}
      </div>
    </div>
  )
}

/** How far reading the robots' errors is. */
function Progress({ done, all }: { done: number; all: number }): React.JSX.Element {
  return (
    <p className="flex items-center gap-2 tabular-nums">
      <Loader2 size={13} className="shrink-0 animate-spin text-brand-500" />
      {all
        ? t('Reading errors: {n} of {all} robots', { n: done, all })
        : t('Reading errors from VOS…')}
    </p>
  )
}

/** What the circles' size and shade say, and the symbols of the floor's landmarks. */
function Legend({
  scale,
  landmarks
}: {
  scale: SpotScale
  landmarks: boolean
}): React.JSX.Element | null {
  if (!scale.samples.length && !landmarks) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[8px] border border-black/[0.08] bg-white/95 px-3 py-1.5 text-[11px] text-gray-600">
      {scale.samples.length > 0 && (
        <span className="flex items-center gap-2">
          {t('Errors')}
          {scale.samples.map((n) => (
            <span key={n} className="flex items-center gap-1 tabular-nums">
              <span
                className="block rounded-full"
                style={{
                  width: 2 * scale.radius(n),
                  height: 2 * scale.radius(n),
                  background: scale.fill(n)
                }}
              />
              {n}
            </span>
          ))}
        </span>
      )}
      {landmarks && (
        <span className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden>
              <rect x="-6" y="-6" width="12" height="12" rx="2" fill={LANDMARK} />
              <path d="M.9-4.1-2.5.7-.2.7-.9 4.1 2.5-.7.2-.7Z" fill="#fff" />
            </svg>
            {t('Charger')}
          </span>
          <span className="flex items-center gap-1.5">
            <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden>
              <rect x="-6" y="-6" width="12" height="12" rx="2" fill={LANDMARK} />
              <rect x="-2.4" y="-2.4" width="4.8" height="4.8" fill="#fff" />
            </svg>
            {t('Workstation')}
          </span>
        </span>
      )}
    </div>
  )
}
