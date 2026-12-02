import { useEffect, useState } from "react";
import { Play } from "lucide-react";
import { agyModelChoices, isAgyOrchestrator, resolveAgyChoice } from "@dawnlit/agent-harness/models";
import {
  AGENT_LABELS,
  type AgentKind,
  type AgentStatus,
  type AnalysisMeta,
  type ContinueChoice,
  type Settings
} from "../../../shared/types";
import { inputCls } from "../lib/cls";
import { claudeChoices, effortRequired, effortsFor, THIRD_PARTY_PROVIDERS } from "../lib/constants";
import { api, useAgentModels, useSettings } from "../lib/hooks";
import { resetLabel } from "../lib/format";
import { AgentStatusLine } from "./AgentStatusLine";
import { AgyRoleFields } from "./AgyRoleFields";
import { ModelOptions } from "./ModelOptions";
import { Button, Field, Modal, SegmentedControl } from "./ui";

/** What an analysis runs on now, with its own agent, or would run on with the other (Settings'). */
function startingChoice(agent: AgentKind, meta: AnalysisMeta, s: Settings): ContinueChoice {
  const own = (meta.agent ?? 'claude') === agent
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
 * with, for that analysis only. Its own agent goes on in the same session; the other one takes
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
  const own: AgentKind = meta.agent ?? 'claude'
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
      <Modal title="Continue with…" onClose={onClose}>
        <p className="text-[13px] text-gray-500">Loading…</p>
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
  const offered = agent === 'agy' ? agyModelChoices(models, selection.model) : claudeChoices(models)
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
    const covered = limit?.thirdParty ? THIRD_PARTY_PROVIDERS.has(provider) : agent === 'claude'
    if (!covered) return ''
    return limit?.resetsAt ? `limit reached until ${resetLabel(limit.resetsAt)}` : 'limit reached'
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
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const configured = agent === 'agy' ? "agy's configured model" : "Claude Code's configured model"
  return (
    <Modal
      title="Continue with…"
      onClose={onClose}
      footer={
        <>
          {error && <span className="mr-auto self-center text-[12.5px] text-red-600">{error}</span>}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Play size={13} />} disabled={busy} onClick={go}>
            {busy ? 'Starting…' : handoff ? `Hand over to ${AGENT_LABELS[agent]}` : 'Continue'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field group label="Agent">
          <SegmentedControl
            ariaLabel="Agent"
            value={agent}
            onChange={setAgent}
            options={(Object.keys(AGENT_LABELS) as AgentKind[]).map((k) => ({
              value: k,
              label: k === own ? `${AGENT_LABELS[k]} · this analysis` : AGENT_LABELS[k],
              title: k === own ? 'The agent this analysis runs on' : undefined
            }))}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field
            label="Model"
            hint={
              listed.loading
                ? `Loading ${AGENT_LABELS[agent]} models…`
                : listed.error
                  ? `Could not list models: ${listed.error}`
                  : agent === 'agy'
                    ? 'From `agy models`, by provider.'
                    : undefined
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
              <option value="">{configured}</option>
              <ModelOptions models={offered} note={providerNote} />
              {selection.model && !offered.some((m) => m.id === selection.model) && (
                <option value={selection.model}>{selection.model}</option>
              )}
            </select>
          </Field>
          <Field
            label="Effort"
            hint={efforts.length === 0 ? 'Not adjustable for this model.' : undefined}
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
                  {efforts.length === 0
                    ? 'Not adjustable'
                    : agent === 'agy'
                      ? 'agy default'
                      : 'Claude Code default'}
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
                ['agyPlanner', 'planner', 'Plans the investigation.'],
                ['agyExecutor', 'executor', 'Carries out the plan.']
              ] as const
            ).map(([key, role, hint]) => (
              <AgyRoleFields
                key={key}
                role={role}
                hint={hint}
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
            ? `A new ${AGENT_LABELS[agent]} session takes over. It first reads handoff.md in the workspace: the conversation so far, with tool results shortened. It works on in the same workspace, with the files written there. What ${AGENT_LABELS[own]} kept only in its session, such as its plan, does not carry over. Follow-ups go to ${AGENT_LABELS[agent]} from then on.`
            : `The same ${AGENT_LABELS[agent]} session goes on with this model, and so do follow-ups.`}{' '}
          For this analysis only: Settings stay as they are.
        </p>
        <AgentStatusLine
          status={status?.agent === agent ? status.status : null}
          checking={status?.agent !== agent}
        />
      </div>
    </Modal>
  )
}
