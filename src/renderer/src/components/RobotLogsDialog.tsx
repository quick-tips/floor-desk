import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle,
  Download,
  FolderInput,
  FolderOpen,
  Image,
  Loader2,
  Play,
  ScrollText,
  Search
} from 'lucide-react'
import {
  AGENT_LABELS,
  type AgentKind,
  normalizeReportLanguage,
  type RobotLogStage,
  type VosLogModules,
  type VosRobot,
  type VosRobotLogRequest,
  type VosRobotLogResult
} from '../../../shared/types'
import { msToWall, wallMsOf, wallToMs } from '../../../shared/vos'
import { ReportLanguageSelect } from './ReportLanguageSelect'
import { Button, Field, Modal } from './ui'
import { cx, inputBase, inputCls, searchInputCls } from '../lib/cls'
import { api, locationById, useSettings } from '../lib/hooks'
import { formatBytes } from '../lib/format'
import { useNav } from '../lib/nav'
import { type LogsRobot, logsRobotOf } from '../lib/robot'
import { type TemplateId, TEMPLATES } from '../lib/templates'

const ipcError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

// Runs are kept at module level, so a download (and the analysis after it) goes on, and shows its
// state again, after the dialog is closed and reopened for the same robot and time.

type Run =
  | { state: 'busy'; got: number; total: number; stage?: RobotLogStage; analyze: boolean }
  | { state: 'done'; result: VosRobotLogResult }
  | { state: 'error'; error: string }

const runs = new Map<string, Run>()
const listeners = new Set<() => void>()

function setRun(key: string, r: Run): void {
  runs.set(key, r)
  listeners.forEach((l) => l())
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

api.on('vos:download', (key, got, total) => {
  const r = runs.get(key as string)
  if (r?.state === 'busy')
    setRun(key as string, { ...r, got: got as number, total: total as number })
})

api.on('vos:robotLogs', (key, stage) => {
  const r = runs.get(key as string)
  if (r?.state === 'busy') setRun(key as string, { ...r, stage: stage as RobotLogStage })
})

async function startRun(req: VosRobotLogRequest): Promise<VosRobotLogResult | null> {
  if (runs.get(req.key)?.state === 'busy') return null
  setRun(req.key, { state: 'busy', got: 0, total: 0, analyze: !!req.analyze })
  try {
    const result = await api.vosDownloadRobotLogs(req)
    setRun(req.key, { state: 'done', result })
    return result
  } catch (e) {
    setRun(req.key, { state: 'error', error: ipcError(e) })
    return null
  }
}

const nowWall = (): string => msToWall(wallMsOf(new Date()))
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * The Robot Logs app's Download: the robot's own logs from `minutes` (1–15, default 15) before to
 * after a time, for the chosen modules (all by default), saved into the Downloads folder.
 * Download & analyze then extracts them into the library and starts an analysis on them, and opens
 * it if this dialog is still open. Without `robot`, the dialog starts with a robot search.
 */
export default function RobotLogsDialog({
  robot: fixed,
  locationId,
  at,
  faultCodes = '',
  event,
  onClose
}: {
  robot?: LogsRobot
  /** Location whose VOS & library to use; default the active one. */
  locationId?: string
  /** Wall time "YYYY-MM-DD HH:mm:ss"; default now. */
  at?: string
  /** Fault code(s) for the analysis. */
  faultCodes?: string
  /** What VOS recorded that the logs are downloaded for (an event or error), told to the agent. */
  event?: string
  onClose: () => void
}): React.JSX.Element {
  const settings = useSettings()
  const loc = locationById(settings, locationId)
  const { go } = useNav()
  const [robot, setRobot] = useState<LogsRobot | null>(fixed ?? null)
  const [time, setTime] = useState(() => (at ?? nowWall()).slice(0, 19))
  const [minutes, setMinutes] = useState(15)
  // the modules answer remembers which robot it is for, so a changed robot never shows stale ones
  const [loaded, setLoaded] = useState<{
    for: string
    mods?: VosLogModules
    error?: string
  } | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [template, setTemplate] = useState<TemplateId>(faultCodes ? 'fault' : 'root')
  const [question, setQuestion] = useState(
    () => TEMPLATES.find((t) => t.id === (faultCodes ? 'fault' : 'root'))!.text
  )
  const [codes, setCodes] = useState(faultCodes)
  const [agentChoice, setAgentChoice] = useState<AgentKind | null>(null)
  const agent: AgentKind = agentChoice ?? settings?.agent ?? 'claude'
  const [reportLanguageChoice, setReportLanguageChoice] = useState<string | null>(null)
  const reportLanguage = reportLanguageChoice ?? settings?.reportLanguage ?? ''

  const robotKey = robot ? `${locationId ?? ''}|${robot.no ?? ''}|${robot.ip ?? ''}` : ''
  const mods = loaded?.for === robotKey ? (loaded.mods ?? null) : null
  const modsError = loaded?.for === robotKey ? (loaded.error ?? '') : ''
  const key = robot
    ? `logs|${locationId ?? ''}|${robot.ip || robot.no || robot.label}|${time}|${minutes}`
    : ''
  const run = useSyncExternalStore(subscribe, () => (key ? runs.get(key) : undefined))
  const busy = run?.state === 'busy'

  // a finished Download & analyze opens its analysis, unless the dialog was closed meanwhile
  // (set on mount too: StrictMode mounts, unmounts and mounts again in development)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  // by value: callers pass a fresh object on every render
  const robotNo = robot?.no
  const robotIp = robot?.ip
  useEffect(() => {
    if (!robotKey) return
    let live = true
    api
      .vosLogModules({ no: robotNo, ip: robotIp, locationId })
      .then((m) => {
        if (!live) return
        setLoaded({ for: robotKey, mods: m })
        setChosen(new Set(m.groups.flatMap((g) => g.items.map((i) => i.value))))
      })
      .catch((e) => {
        if (live) setLoaded({ for: robotKey, error: ipcError(e) })
      })
    return () => {
      live = false
    }
  }, [robotKey, robotNo, robotIp, locationId])

  const mid = wallToMs(time)
  const range =
    mid === null ? '' : `${msToWall(mid - minutes * 60e3)} – ${msToWall(mid + minutes * 60e3)}`
  const all = mods?.groups.flatMap((g) => g.items.map((i) => i.value)) ?? []
  const toggle = (values: string[], on: boolean): void => {
    const next = new Set(chosen)
    for (const v of values) {
      if (on) next.add(v)
      else next.delete(v)
    }
    setChosen(next)
  }

  const tpl = TEMPLATES.find((t) => t.id === template)!
  const subject =
    codes.trim() ||
    (template !== 'custom' ? tpl.label : question.trim().split('\n')[0].slice(0, 60)) ||
    'Analysis'
  const prompt = [
    question.trim(),
    codes.trim() && `Fault code(s): ${codes.trim()}`,
    event && `What VOS recorded: ${event}`,
    template !== 'health' && `Incident time: ${time} (${timeZone}, this computer's time zone)`,
    `These logs were downloaded from VOS for ${range} (${minutes} min before and after ${time}). The time in the dump folder's name may be that center time rather than when the robot collected the logs.`
  ]
    .filter(Boolean)
    .join('\n\n')

  const download = async (analyze: boolean): Promise<void> => {
    if (!robot || !mods) return
    const result = await startRun({
      no: mods.no,
      ip: robot.ip,
      locationId,
      label: robot.label,
      at: time,
      minutes,
      modules: all.filter((v) => chosen.has(v)),
      key,
      analyze: analyze
        ? {
            title: `${subject} @ ${time.slice(0, 16)}`,
            prompt,
            agent,
            reportLanguage: normalizeReportLanguage(reportLanguage)
          }
        : undefined
    })
    if (result?.analysisId && open.current) {
      go({ page: 'analyses', analysisId: result.analysisId })
      onClose()
    }
  }

  const ready = !!robot && !!mods && chosen.size > 0 && mid !== null && !busy
  const locked = busy
  const locSuffix = (settings?.locations.length ?? 0) > 1 && loc ? ` (${loc.name})` : ''

  // portal: opened from inside an event card, which may re-render or scroll away
  return createPortal(
    <Modal
      title={
        robot
          ? `Download logs · ${robot.label}${locSuffix}`
          : `Download robot logs from VOS${locSuffix}`
      }
      onClose={onClose}
      footer={
        <>
          <Status run={run} locationId={locationId} />
          <Button
            variant="secondary"
            onClick={onClose}
            title={busy ? 'The download goes on in the background' : undefined}
          >
            Close
          </Button>
          <Button
            icon={<Download size={13} />}
            disabled={!ready}
            title="Save the logs into the Downloads folder"
            onClick={() => void download(false)}
          >
            Download
          </Button>
          <Button
            variant="primary"
            icon={<Play size={13} />}
            disabled={!ready || !question.trim()}
            title="Download, extract into the log library, and start the analysis below as soon as the logs are in"
            onClick={() => void download(true)}
          >
            Download & analyze
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-[13px]">
        {!fixed && (
          <RobotSearch
            robot={robot}
            locationId={locationId}
            disabled={locked}
            onPick={(r) => setRobot(r)}
          />
        )}
        {robot?.status === 0 && (
          <p className="flex items-center gap-1.5 rounded-[9px] border border-amber-500/25 bg-amber-500/[0.08] px-3 py-2 text-[12px] text-amber-800">
            <AlertTriangle size={13} className="shrink-0" />
            VOS lists this robot as offline. VOS collects the logs from the robot, so it may not get
            them.
          </p>
        )}

        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <Field label="Time" group>
            <div className="flex items-center gap-1.5">
              <input
                type="datetime-local"
                step={1}
                disabled={locked}
                className={cx(inputBase, 'w-60 tabular-nums')}
                value={time.replace(' ', 'T')}
                onChange={(e) => {
                  const v = e.target.value.replace('T', ' ')
                  if (v) setTime(v.length === 16 ? `${v}:00` : v.slice(0, 19))
                }}
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={locked}
                title="This computer's time now"
                onClick={() => setTime(nowWall())}
              >
                Now
              </Button>
            </div>
          </Field>
          <div className="min-w-56 flex-1 space-y-1.5">
            <span className="block text-[12px] font-medium text-gray-700">
              Before and after: {minutes} min
            </span>
            <input
              type="range"
              min={1}
              max={15}
              value={minutes}
              disabled={locked}
              className="w-full accent-brand-500"
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
            {range && (
              <span className="block text-[11.5px] text-gray-500 tabular-nums">{range}</span>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[12px] font-medium text-gray-700">
              Modules {mods && `(${chosen.size} of ${all.length})`}
            </span>
            <button
              className="text-[12px] font-medium text-brand-600 hover:underline disabled:text-gray-400"
              disabled={!mods || locked}
              onClick={() => toggle(all, true)}
            >
              All
            </button>
            <button
              className="text-[12px] font-medium text-brand-600 hover:underline disabled:text-gray-400"
              disabled={!mods || locked}
              onClick={() => toggle(all, false)}
            >
              None
            </button>
          </div>
          <p className="text-[11.5px] text-gray-500">
            VOS always adds the robot&apos;s parameters and version info.
          </p>
          {!robot && <p className="text-[12px] text-gray-500">Pick a robot first.</p>}
          {modsError && <p className="selectable text-[12px] text-red-600">{modsError}</p>}
          {robot && !mods && !modsError && (
            <p className="flex items-center gap-1.5 text-[12px] text-gray-500">
              <Loader2 size={12} className="animate-spin text-brand-500" /> Loading the robot&apos;s
              modules…
            </p>
          )}
          {mods && (
            <div className="max-h-56 space-y-2.5 overflow-y-auto rounded-[10px] border border-black/[0.08] bg-canvas/55 p-3">
              {mods.groups.map((g) => {
                const values = g.items.map((i) => i.value)
                const n = values.filter((v) => chosen.has(v)).length
                return (
                  <div key={g.label}>
                    <label className="flex cursor-pointer items-center gap-2 text-[12px] font-semibold text-gray-900">
                      <input
                        type="checkbox"
                        disabled={locked}
                        checked={n === values.length}
                        ref={(el) => {
                          if (el) el.indeterminate = n > 0 && n < values.length
                        }}
                        onChange={(e) => toggle(values, e.target.checked)}
                      />
                      {g.label} ({n}/{values.length})
                    </label>
                    <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 pl-5">
                      {g.items.map((i) => (
                        <label
                          key={i.value}
                          className="flex min-w-0 cursor-pointer items-center gap-1.5 text-[12px] text-gray-700"
                          title={i.value}
                        >
                          <input
                            type="checkbox"
                            disabled={locked}
                            checked={chosen.has(i.value)}
                            onChange={(e) => toggle([i.value], e.target.checked)}
                          />
                          <span className="truncate">{i.label}</span>
                          {i.image && <Image size={11} className="shrink-0 text-amber-600" />}
                        </label>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <section className="space-y-3 rounded-[11px] border border-black/[0.07] bg-canvas/75 p-3.5">
          <div>
            <div className="text-[12.5px] font-semibold text-gray-900">Download &amp; analyze</div>
            <p className="mt-0.5 text-[11.5px] leading-snug text-gray-500">
              As soon as the logs are downloaded, they are extracted into the log library and this
              analysis starts, with the skills of the dump&apos;s robot type and the agent&apos;s
              model from Settings.
            </p>
          </div>
          {event && (
            <p className="selectable text-[12px] text-gray-700">
              <span className="text-gray-500">Also tells the agent what VOS recorded: </span>
              {event}
            </p>
          )}
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-[8px] bg-black/[0.06] p-[2px]">
            {TEMPLATES.map((t) => (
              <button
                key={t.id}
                type="button"
                disabled={locked}
                onClick={() => {
                  setTemplate(t.id)
                  if (t.id !== 'custom') setQuestion(t.text)
                }}
                className={cx(
                  'rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-[background-color,color,box-shadow]',
                  template === t.id
                    ? 'bg-white text-gray-900 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)]'
                    : 'text-gray-600 hover:text-gray-900'
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <textarea
            className={cx(inputCls, 'h-20 resize-y')}
            aria-label="What should the agent investigate?"
            disabled={locked}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value)
              setTemplate('custom')
            }}
            placeholder="Describe the problem, what the operators saw, what you want to know…"
          />
          <Field label="Fault code(s)" hint="Optional, e.g. MOC002301, NAV020003">
            <input
              className={inputCls}
              disabled={locked}
              value={codes}
              onChange={(e) => setCodes(e.target.value)}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Agent" hint="Default set in Settings">
              <select
                className={inputCls}
                disabled={locked}
                value={agent}
                onChange={(e) => setAgentChoice(e.target.value as AgentKind)}
              >
                {(Object.keys(AGENT_LABELS) as AgentKind[]).map((k) => (
                  <option key={k} value={k}>
                    {AGENT_LABELS[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field group label="Report language" hint="Default set in Settings">
              <ReportLanguageSelect
                value={reportLanguage}
                onChange={setReportLanguageChoice}
                disabled={locked}
              />
            </Field>
          </div>
        </section>
      </div>
    </Modal>,
    document.body
  )
}

const STATUS: Record<number, [string, string]> = {
  0: ['offline', 'bg-gray-300'],
  1: ['online', 'bg-emerald-500'],
  2: ['under repair', 'bg-amber-500']
}

const STAGE_TEXT: Record<RobotLogStage, string> = {
  extracting: 'Extracting into the log library…',
  analyzing: 'Starting the analysis…'
}

function Status({
  run,
  locationId
}: {
  run: Run | undefined
  locationId?: string
}): React.JSX.Element | null {
  const { go } = useNav()
  if (!run) return null
  if (run.state === 'busy') {
    const text = run.stage
      ? STAGE_TEXT[run.stage]
      : run.got
        ? `${formatBytes(run.got)}${run.total ? ` of ${formatBytes(run.total)}` : ''}`
        : 'VOS is collecting the logs from the robot…'
    return (
      <span className="mr-auto flex min-w-0 items-center gap-1.5 text-[12px] text-gray-600 tabular-nums">
        <Loader2 size={12} className="shrink-0 animate-spin text-brand-500" />
        <span className="truncate">
          {text}
          {run.analyze && !run.stage && (
            <span className="text-gray-400"> You can close this: the analysis still starts.</span>
          )}
        </span>
      </span>
    )
  }
  if (run.state === 'error') {
    return (
      <span
        className="selectable mr-auto flex min-w-0 items-center gap-1 text-[12px] text-red-600"
        title={run.error}
      >
        <AlertTriangle size={12} className="shrink-0" />
        <span className="truncate">{run.error}</span>
      </span>
    )
  }
  const r = run.result
  return (
    <span className="mr-auto flex min-w-0 items-center gap-3 text-[12px]">
      <button
        className="flex shrink-0 items-center gap-1 font-medium text-brand-600 hover:underline"
        title={r.file}
        onClick={() => void api.showItem(r.file)}
      >
        <FolderOpen size={12} /> Saved ({formatBytes(r.bytes)}) — show
      </button>
      {!r.analysisId && !r.analyzeError && <AddToLibrary file={r.file} locationId={locationId} />}
      {r.analysisId && (
        <button
          className="flex shrink-0 items-center gap-1 font-medium text-brand-600 hover:underline"
          onClick={() => go({ page: 'analyses', analysisId: r.analysisId })}
        >
          <ScrollText size={12} /> Open the analysis
        </button>
      )}
      {r.analyzeError && (
        <span
          className="selectable flex min-w-0 items-center gap-1 text-red-600"
          title={r.analyzeError}
        >
          <AlertTriangle size={12} className="shrink-0" />
          <span className="truncate">No analysis: {r.analyzeError}</span>
        </span>
      )}
    </span>
  )
}

function AddToLibrary({
  file,
  locationId
}: {
  file: string
  locationId?: string
}): React.JSX.Element {
  const [added, setAdded] = useState(false)
  return (
    <button
      className="flex shrink-0 items-center gap-1 font-medium text-brand-600 hover:underline disabled:text-gray-400 disabled:no-underline"
      disabled={added}
      title="Extract it into the log library (shows up under Log dumps)"
      onClick={() => {
        setAdded(true)
        void api.importPaths([file], locationId)
      }}
    >
      <FolderInput size={12} /> {added ? 'Added to library' : 'Add to library'}
    </button>
  )
}

/** Find a robot in VOS by IP, robot code or VIN. */
function RobotSearch({
  robot,
  locationId,
  disabled,
  onPick
}: {
  robot: LogsRobot | null
  locationId?: string
  disabled: boolean
  onPick: (r: LogsRobot | null) => void
}): React.JSX.Element {
  const [q, setQ] = useState('')
  const [robots, setRobots] = useState<VosRobot[] | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const seq = useRef(0)

  useEffect(() => {
    if (robot) return
    const n = ++seq.current
    const t = setTimeout(
      () => {
        setLoading(true)
        api
          .vosRobots(q.trim(), locationId)
          .then((r) => {
            if (n !== seq.current) return
            setRobots(r)
            setError('')
          })
          .catch((e) => {
            if (n === seq.current) setError(ipcError(e))
          })
          .finally(() => {
            if (n === seq.current) setLoading(false)
          })
      },
      q ? 300 : 0
    )
    return () => clearTimeout(t)
  }, [q, robot, locationId])

  if (robot) {
    return (
      <Field label="Robot" group>
        <div className="flex items-center gap-2 rounded-[8px] border border-black/[0.08] bg-canvas/60 px-3 py-1.5">
          <span className="font-mono font-medium text-gray-900">{robot.label}</span>
          {robot.ip && robot.ip !== robot.label && (
            <span className="font-mono text-[12px] text-gray-500">{robot.ip}</span>
          )}
          <div className="flex-1" />
          <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onPick(null)}>
            Change
          </Button>
        </div>
      </Field>
    )
  }

  return (
    <Field label="Robot" group>
      <div className="relative">
        <Search size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-gray-400" />
        <input
          autoFocus
          className={cx(searchInputCls, 'h-8 py-1')}
          placeholder="IP, robot code or VIN"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="max-h-44 overflow-y-auto rounded-[9px] border border-black/[0.08] bg-white">
        {error && <p className="selectable p-2.5 text-[12px] text-red-600">{error}</p>}
        {!robots && loading && (
          <p className="flex items-center gap-1.5 p-2.5 text-[12px] text-gray-500">
            <Loader2 size={12} className="animate-spin text-brand-500" /> Loading robots from VOS…
          </p>
        )}
        {robots?.length === 0 && (
          <p className="p-2.5 text-[12px] text-gray-500">No robot in VOS matches “{q}”.</p>
        )}
        {robots?.map((r) => (
          <button
            key={r.vin}
            className="flex w-full items-center gap-2 border-b border-black/[0.05] px-2.5 py-2 text-left text-[12px] transition-colors last:border-0 hover:bg-black/[0.04]"
            onClick={() => onPick(logsRobotOf(r))}
          >
            {r.status !== undefined && (
              <span
                className={cx('h-2 w-2 shrink-0 rounded-full', STATUS[r.status]?.[1])}
                title={STATUS[r.status]?.[0]}
              />
            )}
            <span className="font-mono font-medium text-gray-900">{r.code || r.vin}</span>
            {r.ip && <span className="font-mono text-gray-500">{r.ip}</span>}
            <span className="flex-1" />
            {r.type && <span className="text-gray-400">{r.type}</span>}
          </button>
        ))}
      </div>
    </Field>
  )
}
