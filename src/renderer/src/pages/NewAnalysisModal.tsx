import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Play } from 'lucide-react'
import { ReportLanguageSelect } from '../components/ReportLanguageSelect'
import { Badge, Button, Field, Modal } from '../components/ui'
import { cx, inputCls } from '../lib/cls'
import { isAgyOrchestrator, resolveAgyChoice } from '@dawnlit/agent-harness/models'
import {
  api,
  locationById,
  useAgentModels,
  useLibrary,
  useRobotTypes,
  useSettings,
  useSkill
} from '../lib/hooks'
import { formatCollected, ipcError } from '../lib/format'
import { typeOf } from '../lib/robot'
import { configuredModel, defaultEffort, effortsFor, modelChoices } from '../lib/constants'
import { t, tj } from '../lib/i18n'
import type { AnalysisPrefill } from '../lib/nav'
import { TEMPLATES } from '../lib/templates'
import {
  AGENT_KINDS,
  AGENT_LABELS,
  type AgentKind,
  normalizeReportLanguage,
  reportLanguageOptionText,
  resolveReportLanguage,
  SKILL_ID
} from '../../../shared/types'

export default function NewAnalysisModal({
  dumpId,
  prefill,
  onClose,
  onCreated
}: {
  dumpId: string
  prefill?: AnalysisPrefill
  onClose: () => void
  onCreated: (id: string) => void
}): React.JSX.Element {
  const [lib] = useLibrary()
  const [types] = useRobotTypes()
  const [skill, , skillLoaded] = useSkill()
  const settings = useSettings()
  const dump = lib.dumps.find((d) => d.id === dumpId)
  const type = dump ? typeOf(dump, types) : undefined
  const dumpLoc = dump ? locationById(settings, dump.locationId) : null

  const initialTemplate = TEMPLATES.find((x) => x.id === prefill?.template) ?? TEMPLATES[0]
  const [template, setTemplate] = useState(initialTemplate.id)
  const [question, setQuestion] = useState(initialTemplate.text)
  const [faultCodes, setFaultCodes] = useState(prefill?.faultCodes ?? '')
  const [incidentTime, setIncidentTime] = useState(prefill?.incidentTime ?? '')
  const [title, setTitle] = useState('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [agentChoice, setAgentChoice] = useState<AgentKind | null>(null)
  const [reportLanguageChoice, setReportLanguageChoice] = useState<string | null>(null)
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // until the user picks one, the agent and report language chosen in Settings are used
  const agent: AgentKind = agentChoice ?? settings?.agent ?? 'claude'
  const reportLanguage = reportLanguageChoice ?? settings?.reportLanguage ?? ''
  const defaultReportLang = resolveReportLanguage(settings?.reportLanguage)
  const defaultReportLangLabel = defaultReportLang
    ? reportLanguageOptionText(defaultReportLang)
    : t('Auto (match prompt)')
  const listed = useAgentModels(agent, true)
  // the model and effort Settings give this agent; an analysis that picks neither runs with them
  const saved =
    agent === 'agy'
      ? resolveAgyChoice(settings?.agyModel ?? '', settings?.agyEffort ?? '', listed.models)
      : agent === 'codex'
        ? { model: settings?.codexModel ?? '', effort: settings?.codexEffort ?? '' }
        : { model: settings?.model ?? '', effort: settings?.effort ?? '' }
  const effectiveModel = model || saved.model
  const effortChoices = effortsFor(listed.models, effectiveModel)
  const effortAdjustable = effortChoices.length > 0
  const effectiveEffort = effortAdjustable && effortChoices.includes(effort) ? effort : ''
  // agy's Orchestrators as one "Orchestrator", as Settings and agy's /model show them
  const offered = modelChoices(agent, listed.models, effectiveModel)
  const modelOptions = [
    { value: '', label: t('Default') },
    ...offered.map((m) => ({ value: m.id, label: m.label }))
  ]
  const defaultModel =
    (agent === 'agy' && isAgyOrchestrator(saved.model) ? 'Orchestrator' : '') ||
    offered.find((m) => m.id === saved.model)?.label ||
    saved.model ||
    configuredModel(agent)
  // what the run gets with no effort picked: agy's is resolved against the model it runs, as the run
  // resolves it, so a model listed by level shows the level it will get
  const effortByDefault =
    agent === 'agy'
      ? resolveAgyChoice(effectiveModel, settings?.agyEffort ?? '', listed.models).effort ||
        defaultEffort('agy')
      : saved.effort || defaultEffort(agent)
  // an Orchestrator runs two models, set in Settings
  const orchestratorRoles =
    agent === 'agy' && isAgyOrchestrator(effectiveModel)
      ? t('Planner {planner} · executor {executor} (Settings)', {
          planner: settings?.agyPlanner || t("agy's choice"),
          executor: settings?.agyExecutor || t("agy's choice")
        })
      : ''

  useEffect(() => {
    if (!previewOpen) return
    void api
      .previewSystemPrompt(dumpId, agent, normalizeReportLanguage(reportLanguage))
      .then(setPreview)
  }, [previewOpen, dumpId, agent, reportLanguage])

  const autoTitle = useMemo(() => {
    const tpl = TEMPLATES.find((x) => x.id === template)
    const parts = [faultCodes.trim(), incidentTime.trim() && `@ ${incidentTime.trim()}`]
      .filter(Boolean)
      .join(' ')
    return (
      parts ||
      (tpl && tpl.id !== 'custom' ? t(tpl.label) : question.trim().split('\n')[0].slice(0, 60)) ||
      t('Analysis')
    )
  }, [template, faultCodes, incidentTime, question])

  if (!dump) {
    return (
      <Modal title={t('New analysis')} onClose={onClose}>
        <p className="text-[13px] text-gray-500">{t('Loading dump…')}</p>
      </Modal>
    )
  }

  const prompt = [
    question.trim(),
    faultCodes.trim() && `Fault code(s): ${faultCodes.trim()}`,
    incidentTime.trim() && `Incident time (robot-local): ${incidentTime.trim()}`,
    dump.notes.trim() && `Notes from the user about this dump: ${dump.notes.trim()}`
  ]
    .filter(Boolean)
    .join('\n\n')

  // a title typed here is kept; otherwise the agent's report heading replaces autoTitle
  const ownTitle = titleTouched && title.trim() !== ''

  const start = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const meta = await api.createAnalysis({
        dumpId: dump.id,
        title: ownTitle ? title : autoTitle,
        titleAuto: !ownTitle,
        prompt,
        agent,
        model,
        effort: effectiveEffort,
        reportLanguage: normalizeReportLanguage(reportLanguage)
      })
      onCreated(meta.id)
    } catch (e) {
      setError(ipcError(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={
        <span>
          {t('New analysis')} ·{' '}
          <span className="font-mono text-[13.5px] text-gray-600">{dump.name}</span>
        </span>
      }
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          {error && <span className="mr-auto self-center text-[12.5px] text-red-600">{error}</span>}
          <Button variant="secondary" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button
            variant="primary"
            icon={<Play size={13} />}
            disabled={busy || !question.trim()}
            onClick={start}
          >
            {busy ? t('Starting…') : t('Start analysis')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-gray-500">
          {dumpLoc && (settings?.locations.length ?? 0) > 1 && <Badge>{dumpLoc.name}</Badge>}
          {type ? (
            <Badge color={type.color}>{type.name}</Badge>
          ) : (
            <Badge>{t('Unassigned robot type')}</Badge>
          )}
          <span className="tabular-nums">
            {t('collected {time}', { time: formatCollected(dump.collectedAt) })}
          </span>
          {dump.robot.robotCode && (
            <span className="font-mono text-gray-700">{dump.robot.robotCode}</span>
          )}
        </div>

        <div className="inline-flex flex-wrap items-center gap-0.5 rounded-[8px] bg-black/[0.06] p-[2px]">
          {TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => {
                setTemplate(tpl.id)
                if (tpl.id !== 'custom') setQuestion(tpl.text)
              }}
              className={cx(
                'rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-[background-color,color,box-shadow]',
                template === tpl.id
                  ? 'bg-white text-gray-900 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)]'
                  : 'text-gray-600 hover:text-gray-900'
              )}
            >
              {t(tpl.label)}
            </button>
          ))}
        </div>

        <Field label={t('What should the agent investigate?')}>
          <textarea
            className={cx(inputCls, 'h-28 resize-y')}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value)
              setTemplate('custom')
            }}
            placeholder={t('Describe the problem, what the operators saw, what you want to know…')}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t('Fault code(s)')} hint={t('Optional, e.g. MOC002301, NAV020003')}>
            <input
              className={inputCls}
              value={faultCodes}
              onChange={(e) => setFaultCodes(e.target.value)}
            />
          </Field>
          <Field
            label={t('Incident time')}
            hint={t('Optional, robot-local, e.g. 11:24 or 2026-11-22 11:24:05')}
          >
            <input
              className={inputCls}
              value={incidentTime}
              onChange={(e) => setIncidentTime(e.target.value)}
            />
          </Field>
        </div>

        <Field
          label={t('Title')}
          hint={
            ownTitle
              ? t('Kept as you typed it.')
              : t(
                  'A placeholder: once the report is written, the title the agent gives it (fault, time, cause) replaces this. Type your own to keep it.'
                )
          }
        >
          <input
            className={inputCls}
            value={titleTouched ? title : autoTitle}
            onChange={(e) => {
              setTitle(e.target.value)
              setTitleTouched(true)
            }}
          />
        </Field>

        {skillLoaded && !skill && (
          <p className="flex items-center gap-1.5 rounded-[9px] border border-amber-500/25 bg-amber-500/[0.08] px-3 py-2 text-[12px] text-amber-800">
            <AlertTriangle size={13} className="shrink-0" />
            {tj(
              'The {skill} skill is not installed yet — the agent will investigate directly. You can import or create it on the Skill page.',
              { skill: <code className="font-mono">{SKILL_ID}</code> }
            )}
          </p>
        )}

        <div className="grid grid-cols-3 gap-3 rounded-[10px] border border-black/[0.07] bg-canvas/70 p-3">
          <Field label={t('Agent')} hint={t('Default set in Settings')}>
            <select
              className={inputCls}
              value={agent}
              onChange={(e) => {
                setAgentChoice(e.target.value as AgentKind)
                setModel('')
                setEffort('')
              }}
            >
              {AGENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {AGENT_LABELS[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('Model')}
            hint={
              listed.loading
                ? t('Loading {agent} models…', { agent: AGENT_LABELS[agent] })
                : listed.error
                  ? t('Could not list models: {error}', { error: listed.error })
                  : [t('Default: {value}', { value: defaultModel }), orchestratorRoles]
                      .filter(Boolean)
                      .join(t('. '))
            }
          >
            <select
              className={inputCls}
              value={model}
              onChange={(e) => {
                const nextModel = e.target.value
                setModel(nextModel)
                const nextEfforts = effortsFor(listed.models, nextModel || saved.model)
                if (effort && !nextEfforts.includes(effort)) setEffort('')
              }}
            >
              {modelOptions.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('Effort')}
            hint={
              effortAdjustable
                ? t('Default: {value}', { value: effortByDefault })
                : t('Not adjustable for this model.')
            }
          >
            <select
              className={inputCls}
              value={effectiveEffort}
              disabled={!effortAdjustable}
              onChange={(e) => setEffort(e.target.value)}
            >
              <option value="">{effortAdjustable ? t('Default') : t('Not adjustable')}</option>
              {effortChoices.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field
          group
          label={t('Report language')}
          hint={t('Default in Settings: {language}', { language: defaultReportLangLabel })}
        >
          <ReportLanguageSelect
            value={reportLanguage}
            onChange={setReportLanguageChoice}
            className="max-w-xs"
          />
        </Field>

        <details
          className="rounded-[9px] border border-black/[0.07] bg-canvas/55 px-3 py-2 text-[13px]"
          onToggle={(e) => setPreviewOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary className="cursor-pointer text-[12px] font-medium text-gray-600 hover:text-gray-900">
            {t('Show what the agent will receive')}
          </summary>
          <div className="mt-2.5 space-y-2">
            <div className="text-[11.5px] font-medium text-gray-500">{t('Message:')}</div>
            <pre className="selectable whitespace-pre-wrap rounded-[7px] border border-black/[0.06] bg-white p-2.5 font-mono text-[11.5px] text-gray-700">
              {prompt}
            </pre>
            <div className="text-[11.5px] font-medium text-gray-500">
              {agent === 'agy'
                ? t('Written to AGENTS.md in the workspace (agy loads it as an always-on rule):')
                : agent === 'codex'
                  ? t(
                      "Written to AGENTS.md in the workspace (Codex loads it as the project's instructions):"
                    )
                  : t('Appended to the system prompt:')}
            </div>
            <pre className="selectable max-h-64 overflow-auto whitespace-pre-wrap rounded-[7px] border border-black/[0.06] bg-white p-2.5 font-mono text-[11.5px] text-gray-600">
              {preview ?? t('Loading…')}
            </pre>
          </div>
        </details>
      </div>
    </Modal>
  )
}
