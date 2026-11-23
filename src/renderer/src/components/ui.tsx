import { ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cx, inputCls } from '../lib/cls'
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
        'inline-flex items-center gap-1.5 rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap',
        size === 'sm' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm',
        variant === 'primary' && 'bg-sky-600 text-white hover:bg-sky-500',
        variant === 'secondary' &&
          'bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700',
        variant === 'ghost' && 'text-slate-300 hover:bg-slate-800 hover:text-white',
        variant === 'danger' &&
          'bg-rose-900/60 text-rose-100 hover:bg-rose-800 border border-rose-800',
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
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium',
        !color && 'bg-slate-800 text-slate-300',
        className
      )}
      style={color ? { background: `${color}26`, color } : undefined}
    >
      {children}
    </span>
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
      <span className="block text-xs font-medium uppercase tracking-wide text-slate-400">
        {label}
      </span>
      {children}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </>
  )
  return group ? (
    <div role="group" aria-label={label} className="block space-y-1">
      {body}
    </div>
  ) : (
    <label className="block space-y-1">{body}</label>
  )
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onMouseDown={onClose}
    >
      <div
        className={cx(
          'flex max-h-full w-full flex-col rounded-lg border border-slate-700 bg-slate-900 shadow-2xl',
          width
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button className="text-slate-400 hover:text-white" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <div className="flex justify-end gap-2 border-t border-slate-800 px-4 py-3">{footer}</div>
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
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-slate-400">
      {icon && <div className="text-slate-600">{icon}</div>}
      <div className="text-sm font-medium text-slate-300">{title}</div>
      {children && <div className="max-w-md text-sm">{children}</div>}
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
              <Button variant="ghost" onClick={() => close(null)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={() => close(state.value)}>
                {state.okLabel ?? 'OK'}
              </Button>
            </>
          }
        >
          <Field label={state.label ?? 'Name'}>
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
