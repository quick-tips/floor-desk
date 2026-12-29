import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { isAgyOrchestrator, resolveAgyChoice } from "@dawnlit/agent-harness/models";
import {
  AGENT_KINDS,
  AGENT_LABELS,
  type AgentKind,
  agentKindOf,
  type AgentStatus,
  type AnalysisMeta,
  type ContinueChoice,
  type Settings
} from "../../../shared/types";
import { inputCls } from "../lib/cls";
import {
  configuredModel,
  defaultEffort,
  effortRequired,
  effortsFor,
  modelChoices,
  modelsFrom,
  THIRD_PARTY_PROVIDERS
} from "../lib/constants";
import { api, useAgentModels, useSettings } from "../lib/hooks";
import { ipcError, resetLabel } from "../lib/format";
import { t, tl } from "../lib/i18n";
import { AgentStatusLine } from "./AgentStatusLine";
import { AgyRoleFields } from "./AgyRoleFields";
import { ModelOptions } from "./ModelOptions";
import { Button, Field, Modal, SegmentedControl } from "./ui";

/** What an analysis runs on now, with its own agent, or would run on with another (Settings'). */
function startingChoice(agent: AgentKind, meta: AnalysisMeta, s: Settings): ContinueChoice {
  const own = agentKindOf(meta.agent) === agent
  if (agent === 'codex') {
    return {
      agent,
      model: (own && meta.model) || s.codexModel,
      effort: (own && meta.effort) || s.codexEffort
    }
  }
  if (agent === 'agy') {
    return {
      agent,
      model: (own && meta.model) || s.agyModel,
      effort: (own && meta.effort) || s.agyEffort,
      agyPlanner: (own && meta.agyPlanner) || s.agyPlanner,
      agyExecutor: (own && meta.agyExecutor) || s.agyExecutor
    }
  }
  return { agent, model: (own && meta.model) || s.model, effort: (own && meta.effort) || s.effort }
}

/**
 * Continue with…: the agent and model an analysis that stopped or ended with an error goes on
 * with, for that analysis only. Its own agent goes on in the same session; another one takes
 * over in a new session that reads the conversation so far (handoff.md).
 */
export function ContinueDialog({
  meta,
  onClose,
  onContinued
}: {
  meta: AnalysisMeta
  onClose: () => void
  onContinued: () => void
}): React.JSX.Element {
  const settings = useSettings()
  const own = agentKindOf(meta.agent)
  const [agent, setAgent] = useState<AgentKind>(own)
  /** The choice made for each agent, kept while the other one is looked at. */
  const [picks, setPicks] = useState<Partial<Record<AgentKind, ContinueChoice>>>({})
  const [status, setStatus] = useState<{ agent: AgentKind; status: AgentStatus | null } | null>(
    null
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [now] = useState(() => Date.now())
  const listed = useAgentModels(agent, true)

  // its sign-in and how much of each plan limit is used, to pick a provider with some left
  useEffect(() => {
    let cancelled = false
    api.agentStatus(agent).then(
      (s) => !cancelled && setStatus({ agent, status: s }),
      () => !cancelled && setStatus({ agent, status: null })
    )
    return () => {
      cancelled = true
    }
  }, [agent])

  if (!settings) {
    return (
      <Modal title={t('Continue with…')} onClose={onClose}>
        <p className="text-[13px] text-gray-500">{t('Loading…')}</p>
      </Modal>
    )
  }

  const pick = picks[agent] ?? startingChoice(agent, meta, settings)
  const update = (patch: Partial<ContinueChoice>): void =>
    setPicks({ ...picks, [agent]: { ...pick, ...patch } })
  const models = listed.models
  // agy's choice as a run resolves it: a model listed by level gets a level it takes
  const selection =
    agent === 'agy'
      ? resolveAgyChoice(pick.model, pick.effort, models)
      : { model: pick.model, effort: pick.effort }
  const offered = modelChoices(agent, models, selection.model)
  const efforts = effortsFor(models, selection.model)
  const levelRequired = agent === 'agy' && effortRequired(models, selection.model)
  const orchestrating = agent === 'agy' && isAgyOrchestrator(selection.model)
  const handoff = agent !== own

  // the limit this analysis stopped on, while it lasts: beside the providers it covers
  const limit = meta.limit
  const limitUntil = limit?.resetsAt ? Date.parse(limit.resetsAt) : null
  const limitOn = !!limit && agent === own && (limitUntil === null || limitUntil > now)
  const providerNote = (provider: string): string => {
    if (!limitOn) return ''
    // a Claude Code or Codex limit holds every model; agy's quotas each hold a group of them
    const covered = limit?.thirdParty ? THIRD_PARTY_PROVIDERS.has(provider) : agent !== 'agy'
    if (!covered) return ''
    return limit?.resetsAt
      ? t('limit reached until {when}', { when: resetLabel(limit.resetsAt) })
      : t('limit reached')
  }

  const go = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await api.continueAnalysis(meta.id, {
        with: {
          agent,
          model: selection.model,
          effort: efforts.includes(selection.effort) ? selection.effort : '',
          ...(orchestrating
            ? { agyPlanner: pick.agyPlanner ?? '', agyExecutor: pick.agyExecutor ?? '' }
            : {})
        }
      })
      onContinued()
    } catch (e) {
      setError(ipcError(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('Continue with…')}
      onClose={onClose}
      footer={
        <>
          {error && <span className="mr-auto self-center text-[12.5px] text-red-600">{error}</span>}
          <Button variant="secondary" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button variant="primary" icon={<Play size={13} />} disabled={busy} onClick={go}>
            {busy
              ? t('Starting…')
              : handoff
                ? t('Hand over to {agent}', { agent: AGENT_LABELS[agent] })
                : t('Continue')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field group label={t('Agent')}>
          <SegmentedControl
            ariaLabel={t('Agent')}
            value={agent}
            onChange={setAgent}
            options={AGENT_KINDS.map((k) => ({
              value: k,
              label: k === own ? `${AGENT_LABELS[k]} · ${t('this analysis')}` : AGENT_LABELS[k],
              title: k === own ? t('The agent this analysis runs on') : undefined
            }))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field
            label={t('Model')}
            hint={
              listed.loading
                ? t('Loading {agent} models…', { agent: AGENT_LABELS[agent] })
                : listed.error
                  ? t('Could not list models: {error}', { error: listed.error })
                  : modelsFrom(agent) || undefined
            }
          >
            <select
              className={inputCls}
              value={selection.model}
              onChange={(e) => {
                const model = e.target.value
                const next = effortsFor(models, model)
                update({ model, effort: next.includes(selection.effort) ? selection.effort : '' })
              }}
            >
              <option value="">{configuredModel(agent)}</option>
              <ModelOptions models={offered} note={providerNote} />
              {selection.model && !offered.some((m) => m.id === selection.model) && (
                <option value={selection.model}>{selection.model}</option>
              )}
            </select>
          </Field>
          <Field
            label={t('Effort')}
            hint={efforts.length === 0 ? t('Not adjustable for this model.') : undefined}
          >
            <select
              className={inputCls}
              value={efforts.includes(selection.effort) ? selection.effort : ''}
              disabled={efforts.length === 0}
              onChange={(e) => update({ model: selection.model, effort: e.target.value })}
            >
              {/* a model listed by level has no default one: agy refuses it without a level */}
              {!levelRequired && (
                <option value="">
                  {efforts.length === 0 ? t('Not adjustable') : defaultEffort(agent)}
                </option>
              )}
              {efforts.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {orchestrating && (
          <div className="space-y-3">
            {(
              [
                ['agyPlanner', 'planner', tl('Plans the investigation.')],
                ['agyExecutor', 'executor', tl('Carries out the plan.')]
              ] as const
            ).map(([key, role, hint]) => (
              <AgyRoleFields
                key={key}
                role={role}
                hint={t(hint)}
                value={pick[key] ?? ''}
                models={models}
                onChange={(name) =>
                  update({
                    model: selection.model,
                    ...(key === 'agyPlanner' ? { agyPlanner: name } : { agyExecutor: name })
                  })
                }
                providerNote={providerNote}
              />
            ))}
          </div>
        )}
        <p className="text-[11.5px] leading-relaxed text-gray-500">
          {handoff
            ? t(
                'A new {agent} session takes over. It first reads handoff.md in the workspace: the conversation so far, with tool results shortened. It works on in the same workspace, with the files written there. What {own} kept only in its session, such as its plan, does not carry over. Follow-ups go to {agent} from then on.',
                { agent: AGENT_LABELS[agent], own: AGENT_LABELS[own] }
              )
            : t('The same {agent} session goes on with this model, and so do follow-ups.', {
                agent: AGENT_LABELS[agent]
              })}{' '}
          {t('For this analysis only: Settings stay as they are.')}
        </p>
        <AgentStatusLine
          status={status?.agent === agent ? status.status : null}
          checking={status?.agent !== agent}
        />
      </div>
    </Modal>
  )
}
