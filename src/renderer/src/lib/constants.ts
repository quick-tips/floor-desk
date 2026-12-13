import { agyModelChoices, isAgyOrchestrator } from "@dawnlit/agent-harness/models";
import type { AgentKind, AgentModel } from "../../../shared/types";
import { t } from "./i18n";

/** The levels `--effort` takes, lowest first: what is offered before an agent has listed its models. */
const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

/**
 * Claude Code's models as a picker offers them. Its `default` row is the model it picks itself, which
 * the empty choice ("Claude Code's configured model") already is.
 */
export const claudeChoices = (models: AgentModel[]): AgentModel[] =>
  models.filter((m) => m.id !== 'default')

/**
 * The models a picker offers for `agent`: agy's Orchestrators as one "Orchestrator", as its /model
 * shows them (`selected` keeps the one chosen); Claude Code's without its `default` row.
 */
export function modelChoices(
  agent: AgentKind,
  models: AgentModel[],
  selected: string
): AgentModel[] {
  if (agent === 'agy') return agyModelChoices(models, selected)
  if (agent === 'claude') return claudeChoices(models)
  return models
}

/** What a run is on with no model chosen, in the analysis or in Settings. */
export const configuredModel = (agent: AgentKind): string =>
  ({
    claude: t("Claude Code's configured model"),
    agy: t("agy's configured model"),
    codex: t("Codex's default model")
  })[agent]

/** What a run is on with no effort chosen. */
export const defaultEffort = (agent: AgentKind): string =>
  ({
    claude: t('Claude Code default'),
    agy: t('agy default'),
    codex: t('Codex default')
  })[agent]

/** Where the model list comes from, said under a model picker; empty when nothing needs saying. */
export const modelsFrom = (agent: AgentKind): string =>
  ({
    claude: '',
    agy: t('From `agy models`, by provider.'),
    codex: t('The models your Codex sign-in offers.')
  })[agent]

/**
 * The efforts a model takes: its own when the agent lists it; for the agent's default model (no id)
 * or one it does not list, every level some listed model takes; before the list is in, every level.
 */
export function effortsFor(models: AgentModel[], modelId: string): string[] {
  const model = modelId ? models.find((m) => m.id === modelId) : undefined
  if (model) return model.efforts
  const taken = EFFORT_LEVELS.filter((e) => models.some((m) => m.efforts.includes(e)))
  return taken.length ? taken : EFFORT_LEVELS
}

/** The model has no default level, as agy's leveled models have none: no "default" effort is offered. */
export const effortRequired = (models: AgentModel[], modelId: string): boolean =>
  models.find((m) => m.id === modelId)?.effortRequired === true

/**
 * Who makes a model, read from its id (agy offers Gemini, Claude and GPT models), to group a
 * picker's models. agy's Orchestrator is a group of its own: it plans with one model and hands
 * the plan to another.
 */
function providerOf(id: string): string {
  if (isAgyOrchestrator(id)) return 'Orchestrator'
  if (/^gemini/i.test(id)) return 'Gemini'
  if (/^(claude|opus|sonnet|haiku|fable)/i.test(id)) return 'Claude'
  if (/^gpt/i.test(id)) return 'GPT'
  return t('Other')
}

/** agy's Claude and GPT models share one quota, apart from Gemini's. */
export const THIRD_PARTY_PROVIDERS = new Set(['Claude', 'GPT'])

/** Models by provider, each group where its first model is listed. */
export function byProvider(models: AgentModel[]): { provider: string; models: AgentModel[] }[] {
  const groups = new Map<string, AgentModel[]>()
  for (const m of models) {
    const p = providerOf(m.id)
    groups.set(p, [...(groups.get(p) ?? []), m])
  }
  return [...groups].map(([provider, list]) => ({ provider, models: list }))
}
