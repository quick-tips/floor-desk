import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronRight,
  FileText,
  FolderOpen,
  Loader2,
  MessageSquare,
  Pencil,
  ScrollText,
  Search,
  Send,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wrench
} from 'lucide-react'
import {
  AGENT_LABELS,
  ALL_LOCATIONS,
  type AnalysisEvent,
  type AnalysisMeta,
  resolveReportLanguage
} from '../../../shared/types'
import { Markdown } from '../components/Markdown'
import { ReportPane } from '../components/ReportPane'
import { Badge, Button, Empty } from '../components/ui'
import { cx, inputCls } from '../lib/cls'
import { usePrompt } from '../lib/prompt'
import { activeLocationOf, api, useAnalyses, useLibrary, useSettings } from '../lib/hooks'
import { formatCost, formatDuration, timeAgo } from '../lib/format'
import {
  buildTranscript,
  toolKind,
  ToolResult,
  toolSummary,
  TranscriptItem
} from '../lib/transcript'
import { useNav } from '../lib/nav'
import { StatusDot } from './LogsPage'

export default function AnalysesPage({ analysisId }: { analysisId?: string }): React.JSX.Element {
  const [analyses] = useAnalyses()
  const [lib] = useLibrary()
  const settings = useSettings()
  const { go } = useNav()
  const [q, setQ] = useState('')

  const locations = useMemo(() => settings?.locations ?? [], [settings])
  const defaultLocId = locations[0]?.id ?? 'default'
  const activeLoc = activeLocationOf(settings)
  const isAll = settings?.activeLocationId === ALL_LOCATIONS
  const showLocBadge = isAll && locations.length > 1
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const dumpLocMap = useMemo(
    () => new Map(lib.dumps.map((d) => [d.id, d.locationId])),
    [lib.dumps]
  )
  const locIdOf = (a: AnalysisMeta): string =>
    a.locationId ?? dumpLocMap.get(a.dumpId) ?? defaultLocId

  const locAnalyses = activeLoc
    ? analyses.filter((a) => locIdOf(a) === activeLoc.id)
    : analyses

  const needle = q.trim().toLowerCase()
  const filtered = locAnalyses.filter((a) => {
    if (!needle) return true
    const locName = locById.get(locIdOf(a))?.name ?? ''
    return [a.title, a.dumpName, a.robotTypeName, locName].some((s) =>
      s.toLowerCase().includes(needle)
    )
  })
  const selected = locAnalyses.find((a) => a.id === analysisId)

  return (
    <div className="flex h-full">
      <section className="flex w-80 shrink-0 flex-col border-r border-gray-200">
        <header className="space-y-2 border-b border-gray-200 p-3">
          <h1 className="text-lg font-semibold">Analyses</h1>
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-gray-500" />
            <input
              className={cx(inputCls, 'pl-8')}
              placeholder="Search…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {filtered.length === 0 && (
            <div className="space-y-2 p-4 text-sm text-gray-500">
              <p>
                {locAnalyses.length === 0 && activeLoc && locations.length > 1
                  ? `No analyses in ${activeLoc.name} yet.`
                  : 'No analyses yet.'}{' '}
                Open a dump on the{' '}
                <button
                  className="text-brand-600 hover:underline"
                  onClick={() => go({ page: 'logs' })}
                >
                  Log dumps
                </button>{' '}
                page and click <b>New analysis</b>.
              </p>
              {locAnalyses.length === 0 && activeLoc && analyses.length > 0 && (
                <button
                  className="text-xs text-brand-600 hover:underline"
                  onClick={() => void api.setActiveLocation(ALL_LOCATIONS)}
                >
                  Show all {analyses.length} analyses across all locations
                </button>
              )}
            </div>
          )}
          {filtered.map((a) => {
            const locName = locById.get(locIdOf(a))?.name
            return (
              <button
                key={a.id}
                onClick={() => go({ page: 'analyses', analysisId: a.id })}
                className={cx(
                  'block w-full border-b border-gray-200 px-3 py-2.5 text-left',
                  a.id === analysisId ? 'bg-brand-50' : 'hover:bg-gray-100'
                )}
              >
                <div className="flex items-center gap-2">
                  <StatusDot status={a.status} />
                  <span className="flex-1 truncate text-sm text-gray-800">{a.title}</span>
                  {a.hasReport && <FileText size={13} className="text-green-600" />}
                </div>
                <div className="mt-0.5 flex items-center gap-2 pl-4 text-xs text-gray-500">
                  <span className="truncate font-mono">{a.dumpName}</span>
                  {showLocBadge && locName && (
                    <Badge className="shrink-0 py-0 text-[10px]">{locName}</Badge>
                  )}
                  <span className="ml-auto shrink-0">{timeAgo(a.createdAt)}</span>
                </div>
              </button>
            )
          })}
        </div>
      </section>
      <section className="min-w-0 flex-1">
        {selected ? (
          <AnalysisView
            key={selected.id}
            meta={selected}
            locationName={locations.length > 1 ? locById.get(locIdOf(selected))?.name : undefined}
          />
        ) : (
          <Empty icon={<ScrollText size={40} />} title="Pick an analysis">
            Or start a new one from a dump on the Log dumps page.
          </Empty>
        )}
      </section>
    </div>
  )
}

function eventKey(evt: AnalysisEvent): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const e = evt as any
  return e.uuid ?? `${e.type}:${e.ts ?? ''}:${e.message?.id ?? ''}:${e.session_id ?? ''}`
}

function AnalysisView({
  meta,
  locationName
}: {
  meta: AnalysisMeta
  locationName?: string
}): React.JSX.Element {
  const { go } = useNav()
  const prompt = usePrompt()
  const [events, setEvents] = useState<AnalysisEvent[]>([])
  const [liveText, setLiveText] = useState('')
  const [liveTool, setLiveTool] = useState('')
  const [tab, setTab] = useState<'chat' | 'report'>('chat')
  const [report, setReport] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [sendError, setSendError] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  // subscribe first, then load persisted events, then merge anything that arrived in between
  useEffect(() => {
    let loaded = false
    const pending: AnalysisEvent[] = []
    const off = api.on('analysis:event', (id, evt) => {
      if (id !== meta.id) return
      const e = evt as AnalysisEvent
      if (e.type === 'stream_event') {
        const se = e.event
        if (se?.type === 'content_block_start') {
          if (se.content_block?.type === 'text') setLiveText('')
          if (se.content_block?.type === 'tool_use') setLiveTool(se.content_block.name ?? '')
        } else if (se?.type === 'content_block_delta' && se.delta?.type === 'text_delta') {
          setLiveTool('')
          setLiveText((t) => t + se.delta.text)
        }
        return
      }
      if (e.type === 'assistant') {
        setLiveText('')
        setLiveTool('')
      }
      if (!loaded) pending.push(e)
      else setEvents((prev) => [...prev, e])
    })
    void api.getAnalysis(meta.id).then((r) => {
      const base = r?.events ?? []
      const seen = new Set(base.map(eventKey))
      setEvents([...base, ...pending.filter((p) => !seen.has(eventKey(p)))])
      loaded = true
    })
    return off
  }, [meta.id])

  useEffect(() => {
    void api.readReport(meta.id).then(setReport)
  }, [meta.id, meta.updatedAt, meta.hasReport])

  const items = useMemo(() => buildTranscript(events), [events])

  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [items, liveText, liveTool])

  const running = meta.status === 'running'
  const reportLang = resolveReportLanguage(meta.reportLanguage)

  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || running) return
    setSendError('')
    try {
      await api.sendFollowUp(meta.id, text)
      setDraft('')
      stickToBottom.current = true
    } catch (e) {
      setSendError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-gray-200 px-5 py-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-lg font-semibold">{meta.title}</h2>
              <button
                className="text-gray-500 hover:text-gray-800"
                title="Rename"
                onClick={async () => {
                  const t = await prompt('Rename analysis', {
                    defaultValue: meta.title,
                    label: 'Title'
                  })
                  if (t) await api.renameAnalysis(meta.id, t)
                }}
              >
                <Pencil size={14} />
              </button>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-600">
              <StatusBadge status={meta.status} />
              <button
                className="font-mono text-brand-600 hover:underline"
                onClick={() => go({ page: 'logs', dumpId: meta.dumpId })}
              >
                {meta.dumpName}
              </button>
              {locationName && <Badge>{locationName}</Badge>}
              <span>· {meta.robotTypeName}</span>
              <span>· {AGENT_LABELS[meta.agent ?? 'claude']}</span>
              {meta.skills.map((s) => (
                <Badge key={s}>
                  <Sparkles size={10} />
                  {s}
                </Badge>
              ))}
              {meta.model && <span>· {meta.model}</span>}
              {meta.effort && <span>· effort {meta.effort}</span>}
              {reportLang && <span>· report: {reportLang.label}</span>}
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            {running && (
              <Button
                variant="danger"
                icon={<Square size={14} />}
                onClick={() => api.stopAnalysis(meta.id)}
              >
                Stop
              </Button>
            )}
            <Button
              icon={<FolderOpen size={15} />}
              onClick={() => api.openWorkspace(meta.id)}
              title="Open the agent's working folder"
            >
              Workspace
            </Button>
            <Button
              variant="ghost"
              icon={<Trash2 size={15} />}
              title="Delete analysis"
              onClick={async () => {
                if (
                  await api.confirm(
                    `Delete "${meta.title}"?`,
                    'The transcript, report and workspace files are deleted.',
                    'Delete'
                  )
                ) {
                  await api.deleteAnalysis(meta.id)
                  go({ page: 'analyses' })
                }
              }}
            />
          </div>
        </div>
        <div className="mt-3 flex gap-1">
          <TabButton
            active={tab === 'chat'}
            onClick={() => setTab('chat')}
            icon={<MessageSquare size={14} />}
          >
            Conversation
          </TabButton>
          <TabButton
            active={tab === 'report'}
            onClick={() => setTab('report')}
            icon={<FileText size={14} />}
          >
            Report{' '}
            {report !== null && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-green-500" />}
          </TabButton>
          <div className="flex-1" />
          {meta.agent === 'agy' ? (
            <div className="self-center text-xs text-gray-500" title="agy does not report a cost">
              {meta.turns} turns · {formatDuration(meta.durationMs)}
            </div>
          ) : (
            <div
              className="self-center text-xs text-gray-500"
              title="Cost as reported by Claude Code (API-equivalent when on a subscription plan)"
            >
              {meta.turns} turns · {formatDuration(meta.durationMs)} · {formatCost(meta.costUsd)}
            </div>
          )}
        </div>
      </header>

      {tab === 'chat' ? (
        <>
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
            onScroll={(e) => {
              const el = e.currentTarget
              stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
            }}
          >
            <div className="mx-auto max-w-4xl space-y-3">
              {items.map((it) => (
                <TranscriptRow key={it.key} item={it} />
              ))}
              {running && liveText && (
                <div className="rounded-lg">
                  <Markdown text={liveText} />
                </div>
              )}
              {running && (
                <div className="flex items-center gap-2 text-sm text-gray-600">
                  <Loader2 size={14} className="animate-spin text-brand-600" />
                  {liveTool ? `Calling ${liveTool}…` : liveText ? 'Writing…' : 'Working…'}
                </div>
              )}
            </div>
          </div>
          <div className="border-t border-gray-200 px-5 py-3">
            <div className="mx-auto flex max-w-4xl gap-2">
              <textarea
                className={cx(inputCls, 'h-16 resize-none')}
                placeholder={
                  running
                    ? 'The agent is working…'
                    : 'Ask a follow-up (Enter to send, Shift+Enter for a new line)'
                }
                value={draft}
                disabled={running}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void send()
                  }
                }}
              />
              <Button
                variant="primary"
                icon={<Send size={15} />}
                disabled={running || !draft.trim()}
                onClick={send}
                className="self-end"
              >
                Send
              </Button>
            </div>
            {sendError && (
              <p className="mx-auto mt-1 max-w-4xl text-xs text-red-600">{sendError}</p>
            )}
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="mx-auto max-w-4xl">
            <ReportPane meta={meta} report={report} />
          </div>
        </div>
      )}
    </div>
  )
}

function TabButton({
  active,
  onClick,
  icon,
  children
}: {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      className={cx(
        'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm',
        active ? 'bg-brand-50 text-brand-600' : 'text-gray-600 hover:text-gray-800'
      )}
    >
      {icon}
      {children}
    </button>
  )
}

function StatusBadge({ status }: { status: AnalysisMeta['status'] }): React.JSX.Element {
  const map = {
    running: ['#1677ff', 'Running'],
    done: ['#52c41a', 'Done'],
    error: ['#ff4d4f', 'Error'],
    stopped: ['#faad14', 'Stopped']
  } as const
  const [color, label] = map[status]
  return <Badge color={color}>{label}</Badge>
}

function TranscriptRow({ item }: { item: TranscriptItem }): React.JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        <div className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3">
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-brand-600">
            You
          </div>
          <div className="selectable whitespace-pre-wrap text-sm text-gray-800">{item.text}</div>
        </div>
      )
    case 'text':
      return (
        <div className={cx(item.nested && 'ml-6 border-l border-gray-200 pl-3 opacity-80')}>
          <Markdown text={item.text} />
        </div>
      )
    case 'tool':
      return <ToolRow item={item} />
    case 'skill-loaded':
      return (
        <details className="text-xs text-gray-500">
          <summary className="flex cursor-pointer items-center gap-1.5">
            <Sparkles size={12} className="text-brand-600" />
            Skill instructions loaded
          </summary>
          <pre className="selectable mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2">
            {item.text}
          </pre>
        </details>
      )
    case 'init':
      return (
        <div className="text-xs text-gray-500">
          Session started · {item.model}
          {item.skills.length > 0 && (
            <>
              {' '}
              · skills available:{' '}
              {item.skills.filter((s) => !BUILTIN_SKILLS.has(s)).join(', ') || 'none'}
            </>
          )}
        </div>
      )
    case 'result':
      return (
        <div
          className={cx(
            'flex items-center gap-2 text-xs',
            item.isError ? 'text-red-600' : 'text-gray-500'
          )}
        >
          {item.isError && <AlertTriangle size={13} />}
          <span>
            {item.isError ? `Turn ended with an error (${item.subtype})` : 'Turn finished'} ·{' '}
            {item.turns} steps · {formatDuration(item.durationMs)}
            {item.costUsd !== null && <> · {formatCost(item.costUsd)}</>}
          </span>
        </div>
      )
    case 'error':
      return (
        <div className="selectable flex gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <pre className="whitespace-pre-wrap font-sans">{item.text}</pre>
        </div>
      )
  }
}

/** Skills bundled with Claude Code itself (shown in init, not interesting here). */
const BUILTIN_SKILLS = new Set([
  'design',
  'design-sync',
  'dataviz',
  'update-config',
  'verify',
  'debug',
  'code-review',
  'simplify',
  'batch',
  'fewer-permission-prompts',
  'doctor',
  'loop',
  'schedule',
  'claude-api',
  'run',
  'run-skill-generator',
  'plugin-authoring'
])

function toolIcon(name: string): React.ReactNode {
  switch (toolKind(name)) {
    case 'shell':
      return <Terminal size={13} />
    case 'skill':
      return <Sparkles size={13} />
    case 'search':
      return <Search size={13} />
    case 'file':
      return <FileText size={13} />
    default:
      return <Wrench size={13} />
  }
}

function ToolRow({ item }: { item: Extract<TranscriptItem, { kind: 'tool' }> }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const pending = !item.result
  const isErr = item.result?.isError
  const hasImages = (item.result?.images.length ?? 0) > 0
  return (
    <div
      className={cx(
        'rounded-md border text-sm',
        isErr ? 'border-red-200' : 'border-gray-200',
        item.nested && 'ml-6'
      )}
    >
      <button
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          size={13}
          className={cx('shrink-0 text-gray-500 transition-transform', open && 'rotate-90')}
        />
        <span className={cx('shrink-0', isErr ? 'text-red-500' : 'text-brand-600')}>
          {toolIcon(item.name)}
        </span>
        <span className="shrink-0 font-medium text-gray-800">{item.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-gray-600">
          {toolSummary(item.name, item.input)}
        </span>
        {pending && <Loader2 size={13} className="shrink-0 animate-spin text-gray-500" />}
        {hasImages && <Badge>{item.result!.images.length} image(s)</Badge>}
      </button>
      {hasImages && !open && <ImageStrip result={item.result!} />}
      {open && (
        <div className="space-y-2 border-t border-gray-200 px-3 py-2">
          <pre className="selectable max-h-60 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2 font-mono text-xs text-gray-700">
            {JSON.stringify(item.input, null, 2)}
          </pre>
          {item.result && <ResultBody result={item.result} />}
        </div>
      )}
    </div>
  )
}

function ImageStrip({ result }: { result: ToolResult }): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-2 px-3 pb-2">
      {result.images.map((img, i) => (
        <img
          key={i}
          src={`data:${img.mediaType};base64,${img.data}`}
          className="max-h-48 rounded border border-gray-200"
        />
      ))}
    </div>
  )
}

function ResultBody({ result }: { result: ToolResult }): React.JSX.Element {
  const [full, setFull] = useState(false)
  const LIMIT = 6000
  const text = full ? result.text : result.text.slice(0, LIMIT)
  return (
    <div>
      {result.text && (
        <pre
          className={cx(
            'selectable max-h-96 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2 font-mono text-xs',
            result.isError ? 'text-red-600' : 'text-gray-600'
          )}
        >
          {text}
          {!full && result.text.length > LIMIT && (
            <button
              className="mt-1 block text-brand-600 hover:underline"
              onClick={() => setFull(true)}
            >
              Show all ({result.text.length.toLocaleString()} chars)
            </button>
          )}
        </pre>
      )}
      {result.images.length > 0 && <ImageStrip result={result} />}
    </div>
  )
}
