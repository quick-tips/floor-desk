import { useState } from 'react'
import {
  normalizeReportLanguage,
  REPORT_LANGUAGES,
  reportLanguageOptionText
} from '../../../shared/types'
import { cx, inputCls } from '../lib/cls'
import { t } from '../lib/i18n'

const OTHER = '__other'

/**
 * Picks a target language for report.md: empty = auto (follow prompt/skill), any built-in
 * language from REPORT_LANGUAGES, or a custom language name entered inline.
 */
export function ReportLanguageSelect({
  value,
  onChange,
  disabled,
  className,
  ariaLabel,
  autoLabel
}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
  ariaLabel?: string
  /** What leaving the language open is called here. */
  autoLabel?: string
}): React.JSX.Element {
  const isPreset = value === '' || REPORT_LANGUAGES.some((l) => l.code === value)
  const [customMode, setCustomMode] = useState(false)
  const isCustom = customMode || !isPreset

  return (
    <div className={cx('space-y-1.5', className)}>
      <select
        aria-label={ariaLabel ?? t('Report output language')}
        className={inputCls}
        disabled={disabled}
        value={isCustom ? OTHER : value}
        onChange={(e) => {
          const v = e.target.value
          if (v === OTHER) {
            setCustomMode(true)
            onChange('')
          } else {
            setCustomMode(false)
            onChange(v)
          }
        }}
      >
        <option value="">{autoLabel ?? t('Auto (match prompt)')}</option>
        {REPORT_LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {reportLanguageOptionText(l)}
          </option>
        ))}
        <option value={OTHER}>{t('Other language…')}</option>
      </select>
      {isCustom && (
        <input
          autoFocus={customMode}
          aria-label={t('Custom report language')}
          className={inputCls}
          disabled={disabled}
          value={value}
          placeholder={t('Language (in English, e.g. Polish)')}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => {
            const norm = normalizeReportLanguage(value)
            if (!norm || REPORT_LANGUAGES.some((l) => l.code === norm)) {
              setCustomMode(false)
            }
            if (norm !== value) onChange(norm)
          }}
        />
      )}
    </div>
  )
}
