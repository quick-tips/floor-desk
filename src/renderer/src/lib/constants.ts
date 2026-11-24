import type { AgentModel } from "../../../shared/types";

/** Model choices passed to `claude --model` (aliases resolve to the latest model of that family). */
export const MODELS = [
  { value: '', label: 'Default' },
  { value: 'opus', label: 'Opus (latest)' },
  { value: 'sonnet', label: 'Sonnet (latest)' },
  { value: 'fable', label: 'Fable (latest)' },
  { value: 'haiku', label: 'Haiku (latest)' }
]
export const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max']

export const AGY_DEFAULT_EFFORTS = ['low', 'medium', 'high', 'xhigh']
const AGY_EFFORT_ID_RE = /^(.+)-(low|medium|high|xhigh|max)$/i

export function splitAgyModelId(id: string): { base: string; effort?: string } {
  const trimmed = id.trim()
  const m = AGY_EFFORT_ID_RE.exec(trimmed)
  return m ? { base: m[1], effort: m[2].toLowerCase() } : { base: trimmed }
}

/**
 * Reconciles a saved or selected agy (model, effort) pair against the grouped models from `agy models`
 * (including migrating legacy `<base>-<effort>` model ids into base model + effort).
 */
export function normalizeAgySelection(
  models: AgentModel[],
  model: string,
  effort: string
): { model: string; effort: string } {
  if (!models.length) return { model, effort }
  if (!model) {
    const valid = !effort || models.some((m) => m.efforts.includes(effort))
    return { model: '', effort: valid ? effort : '' }
  }
  const direct = models.find((m) => m.id === model)
  if (direct) {
    return {
      model: direct.id,
      effort: direct.efforts.includes(effort) ? effort : ''
    }
  }
  const split = splitAgyModelId(model)
  if (split.effort) {
    const base = models.find((m) => m.id === split.base)
    if (base) {
      const chosen = effort || split.effort
      return {
        model: base.id,
        effort: base.efforts.includes(chosen)
          ? chosen
          : base.efforts.includes(split.effort)
            ? split.effort
            : ''
      }
    }
  }
  return { model, effort }
}

/**
 * Effort levels available in the UI for the given agy model selection.
 * Returns `[]` when the selected model does not support `--effort` (e.g. Orchestrator or single-tier models).
 */
export function agyEffortsFor(models: AgentModel[], modelId: string): string[] {
  if (!models.length) {
    if (/orchestrator|coordinator/i.test(modelId)) return []
    return AGY_DEFAULT_EFFORTS
  }
  const norm = normalizeAgySelection(models, modelId, '')
  if (norm.model) {
    const found = models.find((m) => m.id === norm.model)
    if (found) return found.efforts
  }
  const union = EFFORTS.filter((e) => e && models.some((m) => m.efforts.includes(e)))
  return union.length ? union : AGY_DEFAULT_EFFORTS
}
