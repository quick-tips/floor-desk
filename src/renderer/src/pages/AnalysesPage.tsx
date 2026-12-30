import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronRight,
  CircleDot,
  Clock,
  FileText,
  FolderOpen,
  Lightbulb,
  Loader2,
  MessageSquare,
  Pencil,
  Play,
  ScrollText,
  Search,
  Send,
  Server,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Ticket,
  Trash2,
  Wrench
} from 'lucide-react'
import {
  AGENT_LABELS,
  agentKindOf,
  type AgentLimit,
  ALL_LOCATIONS,
  type AnalysisEvent,
  type AnalysisFindings,
  type AnalysisMeta,
  resolveReportLanguage,
  skillVersionLabel
} from '../../../shared/types'
import { ConfidenceBadge } from '../components/ConfidenceBadge'
import { ContinueDialog } from '../components/ContinueDialog'
import { IssueChips, NewIssueDialog } from '../components/IssueDialog'
import { usePaneWidth } from '../components/PaneResizer'
import { Markdown } from '../components/Markdown'
import { ReportPane } from '../components/ReportPane'
import { AnalysisSkillSuggestions } from '../components/SkillSuggestions'
import { TicketChips, TicketDialog } from '../components/TicketDialog'
import { Badge, Button, Empty, ErrorNote, SearchBox, SegmentedControl } from '../components/ui'
import { cx, rowCls } from '../lib/cls'
import { usePrompt } from '../lib/prompt'
import {
  activeLocationOf,
  api,
  useAnalyses,
  useIssues,
  useLibrary,
  useSettings,
  useSkillSuggestions
} from '../lib/hooks'
import {
  formatCost,
  formatDate,
  formatDateTime,
  formatDuration,
  formatTokens,
  ipcError,
  resetLabel,
  timeAgo
} from '../lib/format'
import {
  buildTranscript,
  cacheHitPercent,
  type CacheUse,
  toolKind,
  toolLabel,
  ToolResult,
  toolSummary,
  TranscriptItem
} from '../lib/transcript'
import { issueAboutDump } from '../lib/issues'
import { type LinkScope, LinkScopeContext } from '../lib/links'
import { useNav } from '../lib/nav'
import { dateLocale, t, tj, tl } from '../lib/i18n'
import { StatusDot } from './LogsPage'

export default function AnalysesPage({ analysisId }: { analysisId?: string }): React.JSX.Element {
  const [analyses] = useAnalyses()
  const [lib] = useLibrary()
  const settings = useSettings()
  const { go } = useNav()
  const [q, setQ] = useState('')
  const list = usePaneWidth('analyses', { def: 320, min: 240, max: 560 })

  const locations = useMemo(() => settings?.locations ?? [], [settings])
  const defaultLocId = locations[0]?.id ?? 'default'
  const activeLoc = activeLocationOf(settings)
  const isAll = settings?.activeLocationId === ALL_LOCATIONS
  const showLocBadge = isAll && locations.length > 1
  const locById = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations])
  const dumpLocMap = useMemo(() => new Map(lib.dumps.map((d) => [d.id, d.locationId])), [lib.dumps])
  const locIdOf = (a: AnalysisMeta): string =>
    a.locationId ?? dumpLocMap.get(a.dumpId) ?? defaultLocId

  const locAnalyses = activeLoc ? analyses.filter((a) => locIdOf(a) === activeLoc.id) : analyses

  const needle = q.trim().toLowerCase()
  const filtered = locAnalyses.filter((a) => {
    if (!needle) return true
    const locName = locById.get(locIdOf(a))?.name ?? ''
    const f = a.findings
    return [
      a.title,
      a.dumpName,
      ...(a.extraDumps ?? []).map((d) => d.name),
      a.robotTypeName,
      locName,
      ...(f ? [...f.codes, f.cause, f.category, f.qr ?? ''] : [])
    ].some((s) => s.toLowerCase().includes(needle))
  })
  const selected = locAnalyses.find((a) => a.id === analysisId)

  return (
    <div className="flex h-full bg-white">
      <section
        style={{ width: list.width }}
        className="relative flex shrink-0 flex-col border-r border-black/[0.08] bg-canvas"
      >
        <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
          <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">
            {t('Analyses')}
          </h1>
          <SearchBox placeholder={t('Search…')} value={q} onChange={(e) => setQ(e.target.value)} />
        </header>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {filtered.length === 0 && (
            <div className="space-y-2 p-3 text-[13px] leading-relaxed text-gray-500">
              <p>
                {locAnalyses.length === 0 && activeLoc && locations.length > 1
                  ? t('No analyses in {name} yet.', { name: activeLoc.name })
                  : t('No analyses yet.')}{' '}
                {tj('Open a dump on the {logs} page and click {new}.', {
                  logs: (
                    <button
                      className="font-medium text-brand-600 hover:underline"
                      onClick={() => go({ page: 'logs' })}
                    >
                      {t('Log dumps')}
                    </button>
                  ),
                  new: <b>{t('New analysis')}</b>
                })}
              </p>
              {locAnalyses.length === 0 && activeLoc && analyses.length > 0 && (
                <button
                  className="text-[12px] font-medium text-brand-600 hover:underline"
                  onClick={() => void api.setActiveLocation(ALL_LOCATIONS)}
                >
                  {t('Show all {n} analyses across all locations', { n: analyses.length })}
                </button>
              )}
            </div>
          )}
          {filtered.map((a) => {
            const locName = locById.get(locIdOf(a))?.name
            const isSelected = a.id === analysisId
            return (
              <button
                key={a.id}
                onClick={() => go({ page: 'analyses', analysisId: a.id })}
                className={cx(
                  'block w-full rounded-[9px] px-3 py-2.5 text-left transition-colors',
                  rowCls(isSelected)
                )}
              >
                <div className="flex items-center gap-2">
                  <StatusDot status={a.status} />
                  <span
                    className={cx(
                      'flex-1 truncate text-[13px]',
                      isSelected ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
                    )}
                  >
                    {a.title}
                  </span>
                  {!!a.tickets?.length && (
                    <span title={t('Ticket submitted')}>
                      <Ticket size={13} className="text-gray-400" />
                    </span>
                  )}
                  {a.hasReport && (
                    <FileText
                      size={13}
                      className={isSelected ? 'text-brand-600' : 'text-emerald-600'}
                    />
                  )}
                </div>
                <div className="mt-1 flex items-center gap-2 pl-4 text-[11.5px] text-gray-500">
                  <span className="truncate font-mono">{a.dumpName}</span>
                  {showLocBadge && locName && (
                    <Badge className="shrink-0 py-0 text-[10px]">{locName}</Badge>
                  )}
                  <span
                    className="ml-auto shrink-0 tabular-nums text-gray-400"
                    title={`${formatDateTime(a.createdAt)} · ${timeAgo(a.createdAt)}`}
                  >
                    {formatDate(a.createdAt)}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
        {list.handle}
      </section>
      <section className="min-w-0 flex-1 bg-white">
        {selected ? (
          <AnalysisView
            key={selected.id}
            meta={selected}
            locationName={locations.length > 1 ? locById.get(locIdOf(selected))?.name : undefined}
          />
        ) : (
          <Empty icon={<ScrollText size={30} strokeWidth={1.6} />} title={t('Pick an analysis')}>
            {t('Or start a new one from a dump on the Log dumps page.')}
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
  const [tab, setTab] = useState<'chat' | 'report' | 'skill'>('chat')
  const [report, setReport] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [sendError, setSendError] = useState('')
  const [continuing, setContinuing] = useState(false)
  /** The Continue with… dialog is open. */
  const [choosing, setChoosing] = useState(false)
  /** The Submit ticket dialog is open. */
  const [ticketing, setTicketing] = useState(false)
  /** The New issue dialog is open. */
  const [filing, setFiling] = useState(false)
  const [issues] = useIssues()
  const [lib] = useLibrary()
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  // links and paths in the conversation and the report: looked for where this analysis worked
  const linkScope = useMemo<LinkScope>(
    () => ({
      analysisId: meta.id,
      reportPath: `${meta.workspace}${api.platform === 'win32' ? '\\' : '/'}report.md`,
      showReport: () => setTab('report')
    }),
    [meta.id, meta.workspace]
  )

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

  const allSuggestions = useSkillSuggestions()
  const suggestions = useMemo(
    () => allSuggestions.filter((s) => s.sightings.some((x) => x.analysisId === meta.id)),
    [allSuggestions, meta.id]
  )

  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [items, liveText, liveTool])

  const running = meta.status === 'running'
  const failed = meta.status === 'error'
  const stopped = meta.status === 'stopped'
  const reportLang = resolveReportLanguage(meta.reportLanguage)
  const dump = lib.dumps.find((d) => d.id === meta.dumpId)

  /** `gemini`: on Gemini models alone from now on (agy, after its other models' quota ran out). */
  const resume = async (gemini = false): Promise<void> => {
    if (continuing) return
    setContinuing(true)
    setSendError('')
    try {
      await api.continueAnalysis(meta.id, { gemini })
      stickToBottom.current = true
    } catch (e) {
      setSendError(ipcError(e))
    } finally {
      setContinuing(false)
    }
  }

  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || running) return
    setSendError('')
    try {
      await api.sendFollowUp(meta.id, text)
      setDraft('')
      stickToBottom.current = true
    } catch (e) {
      setSendError(ipcError(e))
    }
  }

  return (
    <LinkScopeContext.Provider value={linkScope}>
      <div className="flex h-full flex-col">
        {choosing && (
          <ContinueDialog
            meta={meta}
            onClose={() => setChoosing(false)}
            onContinued={() => {
              setChoosing(false)
              setSendError('')
              stickToBottom.current = true
            }}
          />
        )}
        {ticketing && <TicketDialog meta={meta} onClose={() => setTicketing(false)} />}
        {filing && (
          <NewIssueDialog
            prefill={{
              dumps: [{ id: meta.dumpId, name: meta.dumpName }],
              ...(dump && issueAboutDump(dump)),
              ...(meta.locationId && { locationId: meta.locationId }),
              title: meta.title,
              description: meta.findings?.cause ?? '',
              faultCodes: meta.findings?.codes.join(', ') ?? '',
              analyses: [{ id: meta.id, name: meta.title }]
            }}
            onClose={() => setFiling(false)}
          />
        )}
        <header className="app-drag border-b border-black/[0.08] bg-white/90 px-5 py-3.5 backdrop-blur-xl">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-[16px] font-semibold tracking-[-0.015em] text-gray-900">
                  {meta.title}
                </h2>
                <button
                  className="rounded-md p-1 text-gray-400 transition-colors hover:bg-black/[0.05] hover:text-gray-800"
                  title={t('Rename')}
                  onClick={async () => {
                    const title = await prompt(t('Rename analysis'), {
                      defaultValue: meta.title,
                      label: t('Title')
                    })
                    if (title) await api.renameAnalysis(meta.id, title)
                  }}
                >
                  <Pencil size={13} />
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-gray-500">
                <StatusBadge status={meta.status} />
                <button
                  className="font-mono text-[12px] font-medium text-brand-600 hover:underline"
                  onClick={() => go({ page: 'logs', dumpId: meta.dumpId })}
                >
                  {meta.dumpName}
                </button>
                {meta.extraDumps?.map((d) => (
                  <button
                    key={d.dumpId}
                    className="font-mono text-[12px] text-brand-600 hover:underline"
                    title={
                      d.fetched
                        ? t('The agent downloaded this dump from VOS for this analysis')
                        : t('The agent also read this dump from the library')
                    }
                    onClick={() => go({ page: 'logs', dumpId: d.dumpId })}
                  >
                    + {d.name}
                  </button>
                ))}
                {locationName && <Badge>{locationName}</Badge>}
                <span className="tabular-nums" title={timeAgo(meta.createdAt)}>
                  · {formatDateTime(meta.createdAt)}
                </span>
                <span>· {meta.robotTypeName}</span>
                <span>· {AGENT_LABELS[agentKindOf(meta.agent)]}</span>
                {meta.model && <span>· {meta.model}</span>}
                {meta.effort && <span>· {t('effort {effort}', { effort: meta.effort })}</span>}
                {meta.agyPlanner && (
                  <span title={t("This analysis' own Orchestrator planner, over Settings'")}>
                    · {t('planner {name}', { name: meta.agyPlanner })}
                  </span>
                )}
                {meta.agyExecutor && (
                  <span title={t("This analysis' own Orchestrator executor, over Settings'")}>
                    · {t('executor {name}', { name: meta.agyExecutor })}
                  </span>
                )}
                {reportLang && (
                  <span>· {t('report: {language}', { language: reportLang.label })}</span>
                )}
                {meta.skillVersion && (
                  <span
                    title={t(
                      "The skill snapshot this analysis ran with: SKILL.md version, then a fingerprint of the skill's files"
                    )}
                  >
                    · {t('skill {version}', { version: skillVersionLabel(meta.skillVersion) })}
                  </span>
                )}
              </div>
              {meta.findings && <FindingsChips findings={meta.findings} className="mt-1.5" />}
              <TicketChips meta={meta} className="mt-1.5" />
              <IssueChips
                issues={issues.filter((i) => i.analyses.some((l) => l.id === meta.id))}
                className="mt-1.5"
              />
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {running && (
                <Button
                  size="sm"
                  variant="danger"
                  icon={<Square size={12} />}
                  onClick={() => api.stopAnalysis(meta.id)}
                >
                  {t('Stop')}
                </Button>
              )}
              {(stopped || failed) && (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Play size={12} />}
                  disabled={continuing}
                  onClick={() => void resume()}
                  title={
                    stopped
                      ? t('Resume the agent where it stopped, in the same session')
                      : t('Resume the agent where it ended, in the same session')
                  }
                >
                  {t('Continue')}
                </Button>
              )}
              {(stopped || failed) && (
                <Button
                  size="sm"
                  icon={<SlidersHorizontal size={12} />}
                  disabled={continuing}
                  onClick={() => setChoosing(true)}
                  title={t(
                    'Continue on another model or agent: any model Claude Code, agy or Codex offers'
                  )}
                >
                  {t('Continue with…')}
                </Button>
              )}
              {!running && (
                <Button
                  size="sm"
                  icon={<Ticket size={13} />}
                  onClick={() => setTicketing(true)}
                  title={t('Submit a ticket to the support team from this analysis')}
                >
                  {t('Submit ticket')}
                </Button>
              )}
              <Button
                size="sm"
                icon={<CircleDot size={13} />}
                onClick={() => setFiling(true)}
                title={t('New issue from this analysis')}
                aria-label={t('New issue from this analysis')}
              />
              <Button
                size="sm"
                icon={<FolderOpen size={13} />}
                onClick={() => api.openWorkspace(meta.id)}
                title={t("Open the agent's working folder")}
              >
                {t('Workspace')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-gray-500 hover:text-red-600"
                icon={<Trash2 size={14} />}
                title={t('Delete analysis')}
                onClick={async () => {
                  if (
                    await api.confirm(
                      t('Delete "{title}"?', { title: meta.title }),
                      t('The transcript, report and workspace files are deleted.'),
                      t('Delete')
                    )
                  ) {
                    await api.deleteAnalysis(meta.id)
                    go({ page: 'analyses' })
                  }
                }}
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <SegmentedControl
              value={tab}
              onChange={setTab}
              ariaLabel={t('Analysis view')}
              options={[
                {
                  value: 'chat',
                  label: t('Conversation'),
                  icon: <MessageSquare size={13} />
                },
                {
                  value: 'report',
                  icon: <FileText size={13} />,
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      {t('Report')}
                      {report !== null && (
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      )}
                    </span>
                  )
                },
                {
                  value: 'skill',
                  icon: <Lightbulb size={13} />,
                  title: t(
                    'Changes to the diagnosis skill this analysis suggested, apart from the report'
                  ),
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      {t('Skill suggestions')}
                      {suggestions.length > 0 && (
                        <span className="tabular-nums text-gray-400">{suggestions.length}</span>
                      )}
                    </span>
                  )
                }
              ]}
            />
            <div className="flex-1" />
            {agentKindOf(meta.agent) !== 'claude' ? (
              <div
                className="text-[11.5px] text-gray-400 tabular-nums"
                title={t('{agent} does not report a cost', {
                  agent: AGENT_LABELS[agentKindOf(meta.agent)]
                })}
              >
                {t('{n} turns', { n: meta.turns })} · {formatDuration(meta.durationMs)}
              </div>
            ) : (
              <div
                className="text-[11.5px] text-gray-400 tabular-nums"
                title={t(
                  'Cost as reported by Claude Code (API-equivalent when on a subscription plan)'
                )}
              >
                {t('{n} turns', { n: meta.turns })} · {formatDuration(meta.durationMs)} ·{' '}
                {formatCost(meta.costUsd)}
              </div>
            )}
          </div>
        </header>

        {tab === 'chat' ? (
          <>
            <div
              ref={scrollRef}
              className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
              onScroll={(e) => {
                const el = e.currentTarget
                stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
              }}
            >
              <div className="mx-auto max-w-4xl space-y-3.5">
                {items.map((it) => (
                  <TranscriptRow key={it.key} item={it} />
                ))}
                {failed && meta.limit && (
                  <LimitNotice
                    meta={meta}
                    limit={meta.limit}
                    busy={continuing}
                    onGemini={() => void resume(true)}
                    onChoose={() => setChoosing(true)}
                  />
                )}
                {running && liveText && (
                  <div className="rounded-xl">
                    <Markdown text={liveText} />
                  </div>
                )}
                {running && (
                  <div className="inline-flex items-center gap-2 rounded-full bg-brand-500/[0.08] px-3 py-1.5 text-[12.5px] font-medium text-brand-700">
                    <Loader2 size={13} className="animate-spin text-brand-500" />
                    {liveTool
                      ? t('Calling {tool}…', { tool: toolLabel(liveTool) })
                      : liveText
                        ? t('Writing…')
                        : t('Working…')}
                  </div>
                )}
              </div>
            </div>
            <div className="border-t border-black/[0.07] bg-white/90 px-6 py-3.5 backdrop-blur-xl">
              <div className="mx-auto flex max-w-4xl items-end gap-2 rounded-[12px] border border-black/[0.12] bg-canvas/55 p-2 shadow-[inset_0_0.5px_1px_rgba(0,0,0,0.03)] transition focus-within:border-brand-500 focus-within:bg-white focus-within:ring-3 focus-within:ring-brand-500/20">
                <textarea
                  className="h-14 min-w-0 flex-1 resize-none bg-transparent px-2 py-1 text-[13px] text-gray-900 placeholder:text-gray-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  placeholder={
                    running
                      ? t('The agent is working…')
                      : stopped
                        ? t('Stopped. Click Continue to resume, or ask a follow-up (Enter to send)')
                        : failed
                          ? t(
                              'Ended with an error. Click Continue to resume, or ask a follow-up (Enter to send)'
                            )
                          : t('Ask a follow-up (Enter to send, Shift+Enter for a new line)')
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
                  size="sm"
                  variant="primary"
                  icon={<Send size={13} />}
                  disabled={running || !draft.trim()}
                  onClick={send}
                  className="mb-0.5 mr-0.5"
                >
                  {t('Send')}
                </Button>
              </div>
              {sendError && (
                <p className="mx-auto mt-1.5 max-w-4xl text-[12px] text-red-600">{sendError}</p>
              )}
            </div>
          </>
        ) : tab === 'report' ? (
          <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/50 px-6 py-5">
            <div className="mx-auto max-w-4xl space-y-4">
              {meta.findings && <FindingsCard findings={meta.findings} />}
              <ReportPane meta={meta} report={report} />
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/50 px-6 py-5">
            <div className="mx-auto max-w-4xl">
              <AnalysisSkillSuggestions meta={meta} suggestions={suggestions} />
            </div>
          </div>
        )}
      </div>
    </LinkScopeContext.Provider>
  )
}

const CATEGORY_LABELS: Record<string, string> = {
  localization: tl('localization'),
  obstacle: tl('obstacle'),
  safety_edge: tl('safety edge'),
  upper_structure_action: tl('upper structure action'),
  workbin_sensors: tl('workbin sensors'),
  camera_vision: tl('camera vision'),
  motor_driver_power: tl('motor driver power'),
  trajectory_tracking: tl('trajectory tracking'),
  silent_stall: tl('silent stall'),
  network: tl('network'),
  other: tl('other')
}

const categoryLabel = (c: string): string =>
  CATEGORY_LABELS[c] ? t(CATEGORY_LABELS[c]) : c.replace(/_/g, ' ')

/** The agent's recorded conclusion under the analysis title: codes, fault family, confidence. */
function FindingsChips({
  findings,
  className
}: {
  findings: AnalysisFindings
  className?: string
}): React.JSX.Element {
  return (
    <div
      className={cx('flex flex-wrap items-center gap-1.5', className)}
      title={t('Recorded by the agent: {cause}', { cause: findings.cause })}
    >
      {findings.codes.map((c) => (
        <Badge key={c} className="font-mono">
          {c}
        </Badge>
      ))}
      <Badge>{categoryLabel(findings.category)}</Badge>
      <ConfidenceBadge of={findings.confidence} />
    </div>
  )
}

/** The findings the agent recorded (record_findings), above the report. */
function FindingsCard({ findings }: { findings: AnalysisFindings }): React.JSX.Element {
  const where = [
    findings.qr && t('QR {qr}', { qr: findings.qr }),
    findings.position && `x ${findings.position.x}, y ${findings.position.y} mm`
  ].filter(Boolean)
  return (
    <div className="rounded-[10px] border border-black/[0.08] bg-white px-4 py-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
          {t('Findings')}
        </span>
        <FindingsChips findings={findings} />
      </div>
      <p className="selectable mt-2 font-medium text-gray-900">{findings.cause}</p>
      {(findings.at || where.length > 0) && (
        <p className="mt-1 text-[12px] text-gray-500">
          {[findings.at && t('{at} robot clock', { at: findings.at }), ...where]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {findings.checks.length > 0 && (
        <ul className="selectable mt-2 list-disc space-y-0.5 pl-5 text-[12.5px] text-gray-700">
          {findings.checks.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function StatusBadge({ status }: { status: AnalysisMeta['status'] }): React.JSX.Element {
  const map = {
    running: ['#007aff', tl('Running')],
    done: ['#28cd41', tl('Done')],
    error: ['#ff3b30', tl('Error')],
    stopped: ['#ff9f0a', tl('Stopped')]
  } as const
  const [color, label] = map[status]
  return <Badge color={color}>{t(label)}</Badge>
}

function TranscriptRow({ item }: { item: TranscriptItem }): React.JSX.Element | null {
  switch (item.kind) {
    case 'user':
      return (
        <div className="rounded-[12px] border border-brand-500/20 bg-brand-50/75 px-4 py-3">
          <div className="mb-1 text-[11px] font-semibold tracking-[0.01em] text-brand-700">
            {t('You')}
          </div>
          <div className="selectable whitespace-pre-wrap text-[13.5px] leading-relaxed text-gray-900">
            {item.text}
          </div>
        </div>
      )
    case 'continued':
      return (
        <div
          className="flex items-center gap-3 text-[11.5px] font-medium text-gray-400"
          title={t('Sent to the agent: {text}', { text: item.text })}
        >
          <span className="h-px flex-1 bg-black/[0.08]" />
          <span className="inline-flex items-center gap-1.5">
            <Play size={11} />
            {item.handoff
              ? t('Handed over to {agent}, in a new session', { agent: item.with ?? '' })
              : item.with
                ? t('Continued with {agent}', { agent: item.with })
                : t('Continued')}
          </span>
          <span className="h-px flex-1 bg-black/[0.08]" />
        </div>
      )
    case 'text':
      return (
        <div className={cx(item.nested && 'ml-6 border-l-2 border-black/[0.08] pl-3.5 opacity-85')}>
          <Markdown text={item.text} />
        </div>
      )
    case 'tool':
      return <ToolRow item={item} />
    case 'skill-loaded':
      return (
        <details className="text-[12px] text-gray-500">
          <summary className="flex cursor-pointer items-center gap-1.5 font-medium hover:text-gray-800">
            <Sparkles size={12} className="text-brand-500" />
            {t('Skill instructions loaded')}
          </summary>
          <pre className="selectable mt-1.5 max-h-72 overflow-auto whitespace-pre-wrap rounded-[9px] border border-black/[0.07] bg-canvas p-2.5 text-[11.5px] text-gray-700">
            {item.text}
          </pre>
        </details>
      )
    case 'init': {
      const customSkills = item.skills.filter((s) => !BUILTIN_SKILLS.has(s))
      return (
        <div className="text-[11.5px] text-gray-400">
          {t('Session started · {model}', { model: item.model })}
          {customSkills.length > 0 && (
            <> · {t('skill: {names}', { names: customSkills.join(', ') })}</>
          )}
        </div>
      )
    }
    case 'result':
      return (
        <>
          <div
            className={cx(
              'flex items-center gap-2 text-[11.5px] tabular-nums',
              item.isError ? 'text-red-600' : 'text-gray-400'
            )}
          >
            {item.isError && <AlertTriangle size={13} />}
            <span>
              {item.isError
                ? t('Turn ended with an error ({subtype})', { subtype: item.subtype })
                : t('Turn finished')}{' '}
              · {t('{n} steps', { n: item.turns })} · {formatDuration(item.durationMs)}
              {item.costUsd !== null && <> · {formatCost(item.costUsd)}</>}
            </span>
            {item.cache && <CacheHit turn={item.cache} first={item.firstRequest} />}
          </div>
          {/* what the agent said went wrong */}
          {item.isError && item.text && <ErrorText text={item.text} />}
        </>
      )
    case 'error':
      return <ErrorText text={item.text} />
  }
}

/** An error as the agent or its CLI worded it, its lines kept. */
function ErrorText({ text }: { text: string }): React.JSX.Element {
  return (
    <ErrorNote large className="rounded-[10px]">
      <pre className="whitespace-pre-wrap font-sans">{text}</pre>
    </ErrorNote>
  )
}

/**
 * The agent ran out of a usage limit or quota: when it lifts, and, for agy's Claude and GPT models,
 * going on with Gemini models, which have a quota of their own.
 */
function LimitNotice({
  meta,
  limit,
  busy,
  onGemini,
  onChoose
}: {
  meta: AnalysisMeta
  limit: AgentLimit
  busy: boolean
  onGemini: () => void
  /** Opens Continue with…, to pick another model or agent. */
  onChoose: () => void
}): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const resetsAt = limit.resetsAt ? Date.parse(limit.resetsAt) : null
  const gemini = limit.thirdParty && meta.agent === 'agy'
  const what = limit.thirdParty
    ? t("agy's quota for its Claude and GPT models is used up.")
    : t('{agent} reached its usage limit.', { agent: AGENT_LABELS[agentKindOf(meta.agent)] })
  const when =
    resetsAt === null || !limit.resetsAt
      ? t('It did not say when the limit lifts.')
      : resetsAt > now
        ? t(
            'It resets at {when}, in {duration}: Continue on the same models before then ends the same way.',
            { when: resetLabel(limit.resetsAt), duration: formatDuration(resetsAt - now) }
          )
        : t('It reset at {when}: Continue picks up where the agent stopped.', {
            when: resetLabel(limit.resetsAt)
          })
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] border border-amber-500/25 bg-amber-500/[0.07] px-3.5 py-2.5 text-[13px] text-amber-900">
      <Clock size={15} className="shrink-0 text-amber-600" />
      <p className="min-w-0 flex-1">
        {what} {when}
        {gemini && <> {t('Gemini models have a quota of their own.')}</>}
      </p>
      {gemini && (
        <Button
          size="sm"
          variant="primary"
          icon={<Play size={12} />}
          disabled={busy}
          onClick={onGemini}
          title={t(
            "Continue this analysis now, with Gemini models in place of its Claude or GPT ones (the Orchestrator's planner or executor, or its model). For this analysis only: Settings stay as they are."
          )}
        >
          {t('Continue on Gemini')}
        </Button>
      )}
      <Button
        size="sm"
        icon={<SlidersHorizontal size={12} />}
        disabled={busy}
        onClick={onChoose}
        title={t('Continue on another model or agent: any model Claude Code, agy or Codex offers')}
      >
        {t('Continue with…')}
      </Button>
    </div>
  )
}

/**
 * How much of a turn's input came from the prompt cache; the tooltip has the token counts and the
 * first request's share, which shows whether a follow-up or Continue found the conversation still cached.
 */
function CacheHit({
  turn,
  first
}: {
  turn: CacheUse
  first: CacheUse | null
}): React.JSX.Element | null {
  const hit = cacheHitPercent(turn)
  if (hit === null) return null
  const sent = (c: CacheUse): number => c.read + c.written + c.uncached
  const tip = [
    t(
      'Prompt cache, this turn: {read} input tokens read from the cache, {written} written to it, {uncached} sent without it.',
      {
        read: formatTokens(turn.read),
        written: formatTokens(turn.written),
        uncached: formatTokens(turn.uncached)
      }
    ),
    first &&
      sent(first) > 0 &&
      t('First request: {read} of {sent} from the cache ({percent}%).', {
        read: formatTokens(first.read),
        sent: formatTokens(sent(first)),
        percent: cacheHitPercent(first) ?? 0
      })
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <span className="-ml-1 cursor-help tabular-nums" title={tip}>
      · {t('cache hit {percent}%', { percent: hit })}
    </span>
  )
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
    case 'app':
      return <Server size={13} />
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
        'overflow-hidden rounded-[9px] border text-[13px] transition-colors',
        isErr ? 'border-red-500/25 bg-red-500/[0.03]' : 'border-black/[0.08] bg-canvas/60',
        item.nested && 'ml-6'
      )}
    >
      <button
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-black/[0.03]"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          size={13}
          className={cx('shrink-0 text-gray-400 transition-transform', open && 'rotate-90')}
        />
        <span className={cx('shrink-0', isErr ? 'text-red-500' : 'text-brand-600')}>
          {toolIcon(item.name)}
        </span>
        <span className="shrink-0 font-medium text-gray-900" title={item.name}>
          {toolLabel(item.name)}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-gray-500">
          {toolSummary(item.name, item.input)}
        </span>
        {pending && <Loader2 size={13} className="shrink-0 animate-spin text-brand-500" />}
        {hasImages && <Badge>{t('{n} image(s)', { n: item.result!.images.length })}</Badge>}
      </button>
      {hasImages && !open && <ImageStrip result={item.result!} />}
      {open && (
        <div className="space-y-2 border-t border-black/[0.06] bg-white px-3 py-2.5">
          <pre className="selectable max-h-60 overflow-auto whitespace-pre-wrap rounded-[7px] bg-canvas p-2.5 font-mono text-[11.5px] text-gray-700">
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
    <div className="flex flex-wrap gap-2 px-3 pb-2.5">
      {result.images.map((img, i) => (
        <img
          key={i}
          src={`data:${img.mediaType};base64,${img.data}`}
          className="max-h-48 rounded-[8px] border border-black/[0.08]"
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
            'selectable max-h-96 overflow-auto whitespace-pre-wrap rounded-[7px] bg-canvas p-2.5 font-mono text-[11.5px]',
            result.isError ? 'text-red-600' : 'text-gray-600'
          )}
        >
          {text}
          {!full && result.text.length > LIMIT && (
            <button
              className="mt-1.5 block font-sans font-medium text-brand-600 hover:underline"
              onClick={() => setFull(true)}
            >
              {t('Show all ({n} chars)', {
                n: result.text.length.toLocaleString(dateLocale())
              })}
            </button>
          )}
        </pre>
      )}
      {result.images.length > 0 && <ImageStrip result={result} />}
    </div>
  )
}
