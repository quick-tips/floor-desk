import type { AgentModel } from "../../../shared/types";
import { byProvider } from "../lib/constants";

/**
 * A model picker's models as <option>s, under their provider when there are several (agy's
 * Gemini, Claude and GPT). `note`: said beside a provider's name, e.g. that its quota is used up.
 */
export function ModelOptions({
  models,
  note
}: {
  models: AgentModel[]
  note?: (provider: string) => string
}): React.JSX.Element {
  const groups = byProvider(models)
  const option = (m: AgentModel): React.JSX.Element => (
    <option key={m.id} value={m.id}>
      {m.label}
    </option>
  )
  if (groups.length < 2 && !groups.some((g) => note?.(g.provider))) return <>{models.map(option)}</>
  return (
    <>
      {groups.map((g) => (
        <optgroup
          key={g.provider}
          label={[g.provider, note?.(g.provider)].filter(Boolean).join(' — ')}
        >
          {g.models.map(option)}
        </optgroup>
      ))}
    </>
  )
}
