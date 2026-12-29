import type { ReactNode } from "react";
import { inputCls } from "../lib/cls";
import { api } from "../lib/hooks";
import { t } from "../lib/i18n";
import { Field } from "./ui";

/**
 * A location's password for one of its servers. A saved one stays in the main process, encrypted, so
 * this only takes a new one, saved with the location.
 */
export function PasswordField({
  saved,
  savedNote,
  other,
  value,
  onChange,
  onForget
}: {
  /** One is saved for this location. */
  saved: boolean
  /** Goes after the hint that one is saved. */
  savedNote?: ReactNode
  /** What is used while none is saved, if anything. */
  other?: { hint: string; placeholder: string }
  value: string
  onChange: (password: string) => void
  onForget: () => Promise<void>
}): React.JSX.Element {
  const mac = api.platform === 'darwin'
  return (
    <Field
      label={t('Password')}
      hint={
        saved ? (
          <>
            {t('A password is saved for this location (encrypted with {how}).', {
              how: mac ? t('your macOS Keychain') : t('your Windows login')
            })}{' '}
            {savedNote}
            <button
              type="button"
              className="font-medium text-brand-600 hover:underline"
              onClick={() => void onForget()}
            >
              {t('Forget it')}
            </button>
          </>
        ) : other ? (
          other.hint
        ) : mac ? (
          t('Saved encrypted in your macOS Keychain when you click Save.')
        ) : (
          t('Saved encrypted with your Windows login when you click Save.')
        )
      }
    >
      <input
        className={inputCls}
        type="password"
        autoComplete="new-password"
        placeholder={saved ? t('•••••••• (saved)') : (other?.placeholder ?? '')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </Field>
  )
}
