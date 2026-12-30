import { ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Search, X } from 'lucide-react'
import { cx, inputCls, searchInputCls, segmentCls, segmentsCls, tagStyle } from '../lib/cls'
import { t } from '../lib/i18n'
import { PromptCtx, type PromptFn } from '../lib/prompt'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  icon,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant
  size?: 'sm' | 'md'
  icon?: ReactNode
}): React.JSX.Element {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[7px] font-medium whitespace-nowrap transition-[background-color,border-color,box-shadow,color,filter] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-45',
        size === 'sm' ? 'h-7 px-2.5 text-[12px]' : 'h-8 px-3 text-[13px]',
        variant === 'primary' &&
          'bg-gradient-to-b from-[#ff7d1a] to-[#ec6800] text-white shadow-[0_1px_2px_rgba(236,104,0,0.28),inset_0_0.5px_0_rgba(255,255,255,0.28)] hover:brightness-[1.04] active:brightness-95',
        variant === 'secondary' &&
          'border border-black/[0.11] bg-white text-gray-900 shadow-[0_0.5px_1px_rgba(0,0,0,0.06)] hover:bg-gray-50 active:bg-gray-100',
        variant === 'ghost' &&
          'text-gray-600 hover:bg-black/[0.05] hover:text-gray-900 active:bg-black/[0.08]',
        variant === 'danger' &&
          'border border-red-500/25 bg-red-500/[0.07] text-red-600 hover:border-red-500/40 hover:bg-red-500/[0.12] active:bg-red-500/[0.16]',
        className
      )}
    >
      {icon}
      {children}
    </button>
  )
}

export function Badge({
  children,
  color,
  className
}: {
  children: ReactNode
  color?: string
  className?: string
}): React.JSX.Element {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight',
        !color && 'border-black/[0.07] bg-black/[0.045] text-gray-700',
        className
      )}
      style={color ? tagStyle(color) : undefined}
    >
      {children}
    </span>
  )
}

/** Authentic macOS segmented control (elevated white thumb inside a soft recessed pill track). */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className,
  ariaLabel
}: {
  options: { value: T; label: ReactNode; title?: string; icon?: ReactNode }[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'md'
  className?: string
  ariaLabel?: string
}): React.JSX.Element {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cx(segmentsCls, className)}>
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            title={opt.title}
            onClick={() => onChange(opt.value)}
            className={cx(
              'inline-flex items-center justify-center gap-1.5 whitespace-nowrap',
              segmentCls(active, size)
            )}
          >
            {opt.icon}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

/** A choice's label with how many there are of it, for a SegmentedControl. */
export function CountLabel({ label, n }: { label: string; n: number }): React.JSX.Element {
  return (
    <span className="inline-flex items-center gap-1.5">
      {label}
      <span className="text-gray-400 tabular-nums">{n}</span>
    </span>
  )
}

/** A search field with its magnifying glass; `sm` is for a row of small controls. */
export function SearchBox({
  size = 'md',
  className,
  ...input
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> & {
  size?: 'sm' | 'md'
}): React.JSX.Element {
  return (
    <div className={cx('relative', className)}>
      <Search
        size={13}
        className={cx(
          'pointer-events-none absolute left-2.5 text-gray-400',
          size === 'sm' ? 'top-2' : 'top-2.5'
        )}
      />
      <input
        {...input}
        className={cx(searchInputCls, size === 'sm' ? 'h-7 py-0.5 text-[12px]' : 'h-8 py-1')}
      />
    </div>
  )
}

/** What went wrong, in red. `large` is for one among a page's text; `className` has its corners. */
export function ErrorNote({
  large,
  className,
  children
}: {
  large?: boolean
  className: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cx(
        'selectable flex border border-red-500/20 bg-red-500/[0.06] text-red-700',
        large ? 'gap-2 px-3.5 py-2.5 text-[13px]' : 'gap-1.5 p-2.5 text-[12px]',
        className
      )}
    >
      <AlertTriangle size={large ? 15 : 13} className="mt-0.5 shrink-0" />
      {children}
    </div>
  )
}

/** Authentic macOS System Settings toggle switch. */
export function Toggle({
  checked,
  onChange,
  disabled,
  ariaLabel
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  ariaLabel?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative inline-flex h-[20px] w-[35px] shrink-0 items-center rounded-full p-[2px] transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand-500/25 disabled:cursor-not-allowed disabled:opacity-45',
        checked
          ? 'bg-brand-500 shadow-[inset_0_0.5px_1px_rgba(0,0,0,0.12)]'
          : 'bg-black/[0.15] shadow-[inset_0_0.5px_1px_rgba(0,0,0,0.08)]'
      )}
    >
      <span
        className={cx(
          'block h-[16px] w-[16px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.22),0_0_0_0.5px_rgba(0,0,0,0.04)] transition-transform duration-150',
          checked ? 'translate-x-[15px]' : 'translate-x-0'
        )}
      />
    </button>
  )
}

/** System Settings-style grouped inset white card container. */
export function SettingsCard({
  title,
  description,
  action,
  children,
  className
}: {
  title?: ReactNode
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <section className={cx('space-y-2', className)}>
      {(title || description || action) && (
        <div className="flex items-end justify-between gap-3 px-1">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-gray-900">
                {title}
              </h2>
            )}
            {description && <p className="mt-0.5 text-[12px] text-gray-500">{description}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className="mac-card divide-y divide-black/[0.06]">{children}</div>
    </section>
  )
}

/** One setting on a SettingsCard: its name and what it does, and its control on the right. */
export function SettingRow({
  title,
  hint,
  warn,
  off,
  className = 'gap-4 p-4',
  children
}: {
  title: ReactNode
  hint: ReactNode
  /** The hint says that something is wrong. */
  warn?: boolean
  /** Another setting turns this one off. */
  off?: boolean
  className?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <div className={cx('flex items-center justify-between', className)}>
      <div className="min-w-0 flex-1">
        <div className={cx('text-[13px] font-medium', off ? 'text-gray-400' : 'text-gray-900')}>
          {title}
        </div>
        <div className={cx('mt-0.5 text-[11.5px]', warn ? 'text-amber-700' : 'text-gray-500')}>
          {hint}
        </div>
      </div>
      {children}
    </div>
  )
}

export function Field({
  label,
  hint,
  group,
  children
}: {
  label: string
  hint?: ReactNode
  /** Several controls (e.g. a row of buttons): a <label> would route its clicks to the first one. */
  group?: boolean
  children: ReactNode
}): React.JSX.Element {
  const body = (
    <>
      <span className="block text-[12px] font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="block text-[11.5px] leading-snug text-gray-500">{hint}</span>}
    </>
  )
  return group ? (
    <div role="group" aria-label={label} className="block space-y-1.5">
      {body}
    </div>
  ) : (
    <label className="block space-y-1.5">{body}</label>
  )
}

/** What went wrong, at the left of a dialog's buttons. */
export function FooterError({ children }: { children: ReactNode }): React.JSX.Element {
  return <span className="mr-auto self-center text-[12.5px] text-red-600">{children}</span>
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 'max-w-2xl'
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
}): React.JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-6 backdrop-blur-[3px]"
      onMouseDown={onClose}
    >
      <div
        className={cx(
          'mac-sheet flex max-h-full w-full flex-col overflow-hidden rounded-[14px] bg-white/[0.97] backdrop-blur-2xl',
          width
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.07] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">{title}</h2>
          <button
            className="flex h-6 w-6 items-center justify-center rounded-full bg-black/[0.05] text-gray-500 transition-colors hover:bg-black/[0.1] hover:text-gray-900"
            onClick={onClose}
            aria-label={t('Close')}
          >
            <X size={14} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-black/[0.07] bg-gray-50/80 px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

export function Empty({
  icon,
  title,
  children
}: {
  icon?: ReactNode
  title: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 p-8 text-center">
      {icon && (
        <div className="mb-1 flex h-14 w-14 items-center justify-center rounded-2xl bg-black/[0.035] text-gray-400">
          {icon}
        </div>
      )}
      <div className="text-[15px] font-semibold tracking-[-0.015em] text-gray-800">{title}</div>
      {children && (
        <div className="max-w-md text-[13px] leading-relaxed text-gray-500">{children}</div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- prompt dialog (window.prompt is not available in Electron)

export function PromptProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [state, setState] = useState<{
    title: string
    label?: string
    okLabel?: string
    value: string
    resolve: (v: string | null) => void
  } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const prompt = useCallback<PromptFn>(
    (title, opts) =>
      new Promise((resolve) =>
        setState({
          title,
          label: opts?.label,
          okLabel: opts?.okLabel,
          value: opts?.defaultValue ?? '',
          resolve
        })
      ),
    []
  )

  useEffect(() => {
    if (state) setTimeout(() => inputRef.current?.select(), 0)
  }, [state?.title]) // eslint-disable-line react-hooks/exhaustive-deps

  const close = (v: string | null): void => {
    state?.resolve(v)
    setState(null)
  }

  return (
    <PromptCtx.Provider value={prompt}>
      {children}
      {state && (
        <Modal
          title={state.title}
          onClose={() => close(null)}
          width="max-w-md"
          footer={
            <>
              <Button variant="secondary" onClick={() => close(null)}>
                {t('Cancel')}
              </Button>
              <Button variant="primary" onClick={() => close(state.value)}>
                {state.okLabel ?? t('OK')}
              </Button>
            </>
          }
        >
          <Field label={state.label ?? t('Name')}>
            <input
              ref={inputRef}
              className={inputCls}
              value={state.value}
              onChange={(e) => setState({ ...state, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') close(state.value)
              }}
            />
          </Field>
        </Modal>
      )}
    </PromptCtx.Provider>
  )
}
