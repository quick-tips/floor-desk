import { useEffect, useMemo, useState } from 'react'
import { Play, Sparkles } from 'lucide-react'
import { ReportLanguageSelect } from '../components/ReportLanguageSelect'
import { Badge, Button, Field, Modal } from '../components/ui'
import { cx, inputCls } from '../lib/cls'
import { resolveAgyChoice } from '@dawnlit/agent-harness/models'
import {
  api,
  locationById,
  useAgentModels,
  useLibrary,
  useRobotTypes,
  useSettings,
  useSkills
} from '../lib/hooks'
import { formatCollected } from '../lib/format'
import { typeOf } from '../lib/robot'
import { claudeChoices, effortsFor } from '../lib/constants'
import type { AnalysisPrefill } from '../lib/nav'
import { TEMPLATES } from '../lib/templates'
import {
  AGENT_LABELS,
  type AgentKind,
  normalizeReportLanguage,
  reportLanguageOptionText,
  resolveReportLanguage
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
  const [skills] = useSkills()
  const settings = useSettings()
  const dump = lib.dumps.find((d) => d.id === dumpId)
  const type = dump ? typeOf(dump, types) : undefined
  const dumpLoc = dump ? locationById(settings, dump.locationId) : null

  const initialTemplate = TEMPLATES.find((t) => t.id === prefill?.template) ?? TEMPLATES[0]
  const [template, setTemplate] = useState(initialTemplate.id)
  const [question, setQuestion] = useState(initialTemplate.text)
  const [faultCodes, setFaultCodes] = useState(prefill?.faultCodes ?? '')
  const [incidentTime, setIncidentTime] = useState(prefill?.incidentTime ?? '')
  const [title, setTitle] = useState('')
  const [titleTouched, setTitleTouched] = useState(false)
  const [selectedSkills, setSelectedSkills] = useState<string[] | null>(null)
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
    : 'Auto (match prompt)'
  const listed = useAgentModels(agent, true)
  // the model and effort Settings give this agent; an analysis that picks neither runs with them
  const saved =
    agent === 'agy'
      ? resolveAgyChoice(settings?.agyModel ?? '', settings?.agyEffort ?? '', listed.models)
      : { model: settings?.model ?? '', effort: settings?.effort ?? '' }
  const effectiveModel = model || saved.model
  const effortChoices = effortsFor(listed.models, effectiveModel)
  const effortAdjustable = effortChoices.length > 0
  const effectiveEffort = effortAdjustable && effortChoices.includes(effort) ? effort : ''
  const offered = agent === 'agy' ? listed.models : claudeChoices(listed.models)
  const modelOptions = [
    { value: '', label: 'Default' },
    ...offered.map((m) => ({ value: m.id, label: m.label }))
  ]
  const defaultModel =
    offered.find((m) => m.id === saved.model)?.label ||
    saved.model ||
    (agent === 'agy' ? "agy's configured model" : "Claude Code's configured model")
  // what the run gets with no effort picked: agy's is resolved against the model it runs, as the run
  // resolves it, so a model listed by level shows the level it will get
  const defaultEffort =
    agent === 'agy'
      ? resolveAgyChoice(effectiveModel, settings?.agyEffort ?? '', listed.models).effort ||
        'agy default'
      : settings?.effort || 'Claude Code default'

  // until the user changes the selection, the robot type's skills are used
  const chosen = selectedSkills ?? type?.skills ?? []
  const chosenKey = chosen.join('|')

  useEffect(() => {
    if (!previewOpen) return
    void api
      .previewSystemPrompt(
        dumpId,
        chosenKey ? chosenKey.split('|') : [],
        agent,
        normalizeReportLanguage(reportLanguage)
      )
      .then(setPreview)
  }, [previewOpen, chosenKey, dumpId, agent, reportLanguage])

  const autoTitle = useMemo(() => {
    const t = TEMPLATES.find((x) => x.id === template)
    const parts = [faultCodes.trim(), incidentTime.trim() && `@ ${incidentTime.trim()}`]
      .filter(Boolean)
      .join(' ')
    return (
      parts ||
      (t && t.id !== 'custom' ? t.label : question.trim().split('\n')[0].slice(0, 60)) ||
      'Analysis'
    )
  }, [template, faultCodes, incidentTime, question])

  if (!dump) {
    return (
      <Modal title="New analysis" onClose={onClose}>
        <p className="text-sm text-gray-600">Loading dump…</p>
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

  const start = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const meta = await api.createAnalysis({
        dumpId: dump.id,
        title: titleTouched && title.trim() ? title : autoTitle,
        prompt,
        skills: chosen,
        agent,
        model,
        effort: effectiveEffort,
        reportLanguage: normalizeReportLanguage(reportLanguage)
      })
      onCreated(meta.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={
        <span>
          New analysis · <span className="font-mono text-sm text-gray-700">{dump.name}</span>
        </span>
      }
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          {error && <span className="mr-auto self-center text-sm text-red-600">{error}</span>}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<Play size={15} />}
            disabled={busy || !question.trim()}
            onClick={start}
          >
            {busy ? 'Starting…' : 'Start analysis'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
          {dumpLoc && (settings?.locations.length ?? 0) > 1 && <Badge>{dumpLoc.name}</Badge>}
          {type ? (
            <Badge color={type.color}>{type.name}</Badge>
          ) : (
            <Badge>Unassigned robot type</Badge>
          )}
          <span>collected {formatCollected(dump.collectedAt)}</span>
          {dump.robot.robotCode && <span className="font-mono">{dump.robot.robotCode}</span>}
        </div>

        <div className="flex gap-1.5">
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTemplate(t.id)
                if (t.id !== 'custom') setQuestion(t.text)
              }}
              className={cx(
                'rounded-full border px-3 py-1 text-xs',
                template === t.id
                  ? 'border-brand-500 bg-brand-50 text-brand-700'
                  : 'border-gray-300 text-gray-600 hover:text-gray-800'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <Field label="What should the agent investigate?">
          <textarea
            className={cx(inputCls, 'h-28 resize-y')}
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value)
              setTemplate('custom')
            }}
            placeholder="Describe the problem, what the operators saw, what you want to know…"
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Fault code(s)" hint="Optional, e.g. MOC002301, NAV020003">
            <input
              className={inputCls}
              value={faultCodes}
              onChange={(e) => setFaultCodes(e.target.value)}
            />
          </Field>
          <Field
            label="Incident time"
            hint="Optional, robot-local, e.g. 11:24 or 2026-11-22 11:24:05"
          >
            <input
              className={inputCls}
              value={incidentTime}
              onChange={(e) => setIncidentTime(e.target.value)}
            />
          </Field>
        </div>

        <Field label="Title">
          <input
            className={inputCls}
            value={titleTouched ? title : autoTitle}
            onChange={(e) => {
              setTitle(e.target.value)
              setTitleTouched(true)
            }}
          />
        </Field>

        <div>
          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-600">
            Skills given to the agent
          </div>
          {skills.length === 0 ? (
            <p className="text-sm text-amber-700">
              No skills in the library yet. Add one on the Skills page, or run without skills.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {skills.map((s) => (
                <label
                  key={s.id}
                  className={cx(
                    'flex cursor-pointer gap-2 rounded-md border p-2',
                    chosen.includes(s.id)
                      ? 'border-brand-300 bg-brand-50'
                      : 'border-gray-200 hover:border-gray-300'
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={chosen.includes(s.id)}
                    onChange={(e) =>
                      setSelectedSkills(
                        e.target.checked ? [...chosen, s.id] : chosen.filter((x) => x !== s.id)
                      )
                    }
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-sm text-gray-800">
                      <Sparkles size={12} className="text-brand-600" />
                      {s.id}
                      {type?.skills.includes(s.id) && (
                        <span className="text-[10px] text-gray-500">(robot type)</span>
                      )}
                    </span>
                    <span className="line-clamp-2 text-xs text-gray-500">{s.description}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Agent" hint="Default set in Settings">
            <select
              className={inputCls}
              value={agent}
              onChange={(e) => {
                setAgentChoice(e.target.value as AgentKind)
                setModel('')
                setEffort('')
              }}
            >
              {(Object.keys(AGENT_LABELS) as AgentKind[]).map((k) => (
                <option key={k} value={k}>
                  {AGENT_LABELS[k]}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Model"
            hint={
              listed.loading
                ? `Loading ${AGENT_LABELS[agent]} models…`
                : listed.error
                  ? `Could not list models: ${listed.error}`
                  : `Default: ${defaultModel}`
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
            label="Effort"
            hint={effortAdjustable ? `Default: ${defaultEffort}` : 'Not adjustable for this model'}
          >
            <select
              className={inputCls}
              value={effectiveEffort}
              disabled={!effortAdjustable}
              onChange={(e) => setEffort(e.target.value)}
            >
              <option value="">{effortAdjustable ? 'Default' : 'Not adjustable'}</option>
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
          label="Report language"
          hint={`Default in Settings: ${defaultReportLangLabel}`}
        >
          <ReportLanguageSelect
            value={reportLanguage}
            onChange={setReportLanguageChoice}
            className="max-w-xs"
          />
        </Field>

        <details
          className="text-sm"
          onToggle={(e) => setPreviewOpen((e.target as HTMLDetailsElement).open)}
        >
          <summary className="cursor-pointer text-xs text-gray-600">
            Show what the agent will receive
          </summary>
          <div className="mt-2 space-y-2">
            <div className="text-xs text-gray-500">Message:</div>
            <pre className="selectable whitespace-pre-wrap rounded-md bg-gray-50 p-2 text-xs text-gray-700">
              {prompt}
            </pre>
            <div className="text-xs text-gray-500">
              {agent === 'agy'
                ? 'Written to AGENTS.md in the workspace (agy loads it as an always-on rule):'
                : 'Appended to the system prompt:'}
            </div>
            <pre className="selectable max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-gray-50 p-2 text-xs text-gray-600">
              {preview ?? 'Loading…'}
            </pre>
          </div>
        </details>
      </div>
    </Modal>
  )
}
