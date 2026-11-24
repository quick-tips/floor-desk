import type { AgentModel } from "../../../shared/types";

/** The levels `--effort` takes, lowest first: what is offered before an agent has listed its models. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

/**
 * Claude Code's models as a picker offers them. Its `default` row is the model it picks itself, which
 * the empty choice ("Claude Code's configured model") already is.
 */
export const claudeChoices = (models: AgentModel[]): AgentModel[] =>
  models.filter((m) => m.id !== 'default')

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
