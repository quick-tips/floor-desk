import { useSyncExternalStore } from 'react'
import { AlertTriangle, Check, Download, FolderInput, FolderOpen, Loader2 } from 'lucide-react'
import type { VosFault, VosRobot } from '../../../shared/types'
import { errorLogKey } from '../../../shared/vos'
import { api } from '../lib/hooks'
import { formatBytes, ipcError } from '../lib/format'
import { cx } from '../lib/cls'
import { t, tc } from '../lib/i18n'

// Error-log downloads, shared by the VOS errors page and the dump panel. Kept at module level so a
// download keeps its state while you switch pages (not across restarts: the file stays in Downloads).

type DownloadState =
  | { status: 'running'; got: number; total: number }
  | { status: 'done'; file: string; bytes: number; added?: boolean }
  | { status: 'error'; error: string }

const states = new Map<string, DownloadState>()
const listeners = new Set<() => void>()

function set(key: string, s: DownloadState): void {
  states.set(key, s)
  listeners.forEach((l) => l())
}

api.on('vos:download', (key, got, total) => {
  const s = states.get(key as string)
  if (s?.status === 'running')
    set(key as string, { ...s, got: got as number, total: total as number })
})

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

async function start(robot: VosRobot, fault: VosFault, locationId?: string): Promise<void> {
  const key = errorLogKey(robot.vin, fault)
  if (states.get(key)?.status === 'running') return
  set(key, { status: 'running', got: 0, total: 0 })
  try {
    set(key, { status: 'done', ...(await api.vosDownloadErrorLog({ robot, fault, locationId })) })
  } catch (e) {
    set(key, { status: 'error', error: ipcError(e) })
  }
}

const tip = (): string =>
  t(
    'Download the error log VOS captured one minute after this error (program log, original images, system log, basic info) to your Downloads folder. VOS keeps these while its disk has room.'
  )

/**
 * "Error log" download for one fault: idle → progress → Show / Add to library. Renders nothing for
 * rows VOS has no error log for. `compact` shows icons only (dump panel).
 */
export default function ErrorLogButton({
  robot,
  fault,
  locationId,
  compact
}: {
  robot: VosRobot
  fault: VosFault
  locationId?: string
  compact?: boolean
}): React.JSX.Element | null {
  const key = errorLogKey(robot.vin, fault)
  const s = useSyncExternalStore(subscribe, () => states.get(key))
  if (fault.logId === undefined) return null

  // inside the dump panel's <label> rows: don't let a click toggle the row's checkbox
  const act =
    (fn: () => void) =>
    (e: React.MouseEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      fn()
    }
  const btn =
    'inline-flex items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap transition-colors'

  if (s?.status === 'running') {
    const pct = s.total ? Math.min(99, Math.floor((s.got / s.total) * 100)) : null
    return (
      <span
        className={cx(btn, 'text-gray-500 tabular-nums')}
        title={t('Downloading the error log from VOS')}
      >
        <Loader2 size={12} className="animate-spin text-brand-500" />
        {pct !== null ? `${pct}%` : s.got ? formatBytes(s.got) : compact ? '' : t('Starting…')}
      </span>
    )
  }

  if (s?.status === 'done') {
    return (
      <span className="inline-flex items-center gap-0.5">
        <span
          className={cx(btn, 'px-0.5 text-emerald-600')}
          title={t('Saved {file} ({size})', { file: s.file, size: formatBytes(s.bytes) })}
        >
          <Check size={12} />
        </span>
        <button
          className={cx(btn, 'text-brand-600 hover:bg-brand-500/[0.09]')}
          title={
            s.added
              ? t(
                  'Show the error log in its folder (the backup folder, if Settings move archives there once extracted)'
                )
              : t('Show {file} in its folder', { file: s.file })
          }
          onClick={act(() => void api.showItem(s.file))}
        >
          <FolderOpen size={12} />
          {!compact && t('Show')}
        </button>
        <button
          className={cx(btn, 'text-brand-600 hover:bg-brand-500/[0.09] disabled:text-gray-400')}
          disabled={s.added}
          title={
            s.added
              ? t(
                  'Being extracted into the log library: it shows up under Log dumps if it contains robot logs'
                )
              : t(
                  'Extract it into the log library to analyze it (shows up under Log dumps if it contains robot logs)'
                )
          }
          onClick={act(() => {
            set(key, { ...s, added: true })
            void api.importPaths([s.file], locationId)
          })}
        >
          <FolderInput size={12} />
          {!compact && (s.added ? tc('library', 'Added') : t('Add to library'))}
        </button>
      </span>
    )
  }

  const failed = s?.status === 'error'
  const button = (
    <button
      className={cx(
        btn,
        failed ? 'text-red-600 hover:bg-red-500/[0.09]' : 'text-brand-600 hover:bg-brand-500/[0.09]'
      )}
      title={failed ? `${s.error}\n\n${t('Click to try again.')}` : tip()}
      onClick={act(() => void start(robot, fault, locationId))}
    >
      {failed ? <AlertTriangle size={12} /> : <Download size={12} />}
      {!compact && (failed ? t('Retry') : t('Error log'))}
    </button>
  )
  if (!failed || compact) return button
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      {button}
      <span className="selectable max-w-56 truncate text-[11px] text-red-600" title={s.error}>
        {s.error}
      </span>
    </span>
  )
}
