import { type TemplateId, TEMPLATES } from "../../../shared/templates";
import { cx, segmentCls, segmentsCls } from "../lib/cls";
import { t } from "../lib/i18n";

/** The questions an analysis can start from. `question` comes with all but one's own (custom). */
export function TemplatePicker({
  picked,
  disabled,
  onPick
}: {
  picked: TemplateId
  disabled?: boolean
  onPick: (id: TemplateId, question?: string) => void
}): React.JSX.Element {
  return (
    <div className={cx(segmentsCls, 'flex-wrap gap-0.5')}>
      {TEMPLATES.map(({ id, label, text }) => (
        <button
          key={id}
          type="button"
          disabled={disabled}
          onClick={() => onPick(id, id === 'custom' ? undefined : text)}
          className={segmentCls(picked === id)}
        >
          {t(label)}
        </button>
      ))}
    </div>
  )
}
