import { agyRoleName, isAgyOrchestrator, splitAgyRoleName } from "@dawnlit/agent-harness/models";
import type { AgentModel } from "../../../shared/types";
import { inputCls } from "../lib/cls";
import { t } from "../lib/i18n";
import { ModelOptions } from "./ModelOptions";
import { Field } from "./ui";

/**
 * One of an agy Orchestrator's two models, its model and effort chosen apart as agy's /model does.
 * Saved as agy's name for the two ("Gemini 4 Carbon (High)"), which is what agy reads: a new model
 * keeps the effort when it takes it, else gets the one /model would.
 */
export function AgyRoleFields({
  role,
  hint,
  value,
  models,
  onChange,
  onFocus,
  providerNote
}: {
  role: 'planner' | 'executor'
  hint: string
  /** agy's name for the model and level; empty for agy's choice. */
  value: string
  models: AgentModel[]
  onChange: (name: string) => void
  onFocus?: () => void
  /** Said beside a provider's name in the list (see ModelOptions). */
  providerNote?: (provider: string) => string
}): React.JSX.Element {
  const offered = models.filter((m) => !isAgyOrchestrator(m.id))
  const choice = splitAgyRoleName(models, value)
  // a name no listed model goes by (or the list not in yet): shown as it is, until another is picked
  const unlisted = value !== '' && !choice
  const efforts = offered.find((m) => m.id === choice?.model)?.efforts ?? []
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field
        label={role === 'planner' ? t('Orchestrator planner') : t('Orchestrator executor')}
        hint={hint}
      >
        <select
          className={inputCls}
          value={unlisted ? value : (choice?.model ?? '')}
          onFocus={onFocus}
          onChange={(e) => {
            const id = e.target.value
            if (unlisted && id === value) return
            onChange(id ? agyRoleName(models, id, choice?.effort) : '')
          }}
        >
          <option value="">{t("agy's choice")}</option>
          <ModelOptions models={offered} note={providerNote} />
          {unlisted && <option value={value}>{value}</option>}
        </select>
      </Field>
      <Field
        label={role === 'planner' ? t('Planner effort') : t('Executor effort')}
        hint={choice && efforts.length === 0 ? t('Not adjustable for this model.') : undefined}
      >
        <select
          className={inputCls}
          value={choice?.effort ?? ''}
          disabled={efforts.length === 0}
          onFocus={onFocus}
          onChange={(e) => choice && onChange(agyRoleName(models, choice.model, e.target.value))}
        >
          {/* a leveled model is named with its level, so it has no default one */}
          {efforts.length === 0 && (
            <option value="">
              {choice ? t('Not adjustable') : unlisted ? t('As named') : t("agy's choice")}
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
  )
}
