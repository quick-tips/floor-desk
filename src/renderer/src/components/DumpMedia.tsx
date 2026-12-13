// A dump's photos and videos (src/shared/media.ts): the dump panel's card, and a viewer over the
// window. They are added here (Add…, or dropped on the Log dumps page) or from FloorPilot.

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  FolderOpen,
  ImageIcon,
  Loader2,
  Play,
  Trash2,
  X
} from 'lucide-react'
import { type DumpMedia, mediaUrl } from '../../../shared/media'
import type { Dump } from '../../../shared/types'
import { cx } from '../lib/cls'
import { formatBytes, ipcError } from '../lib/format'
import { api } from '../lib/hooks'
import { addMedia, useAddState } from '../lib/mediaAdd'
import { dateLocale, t, tj } from '../lib/i18n'

const trash = (): string => (api.platform === 'darwin' ? t('the Trash') : t('the Recycle Bin'))

export default function DumpMediaCard({ dump }: { dump: Dump }): React.JSX.Element {
  const [items, setItems] = useState<DumpMedia[] | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const add = useAddState(dump.id)

  const load = useCallback(
    () =>
      api.listDumpMedia(dump.id).then(
        (list) => {
          setItems(list)
          setError('')
        },
        (e: unknown) => setError(ipcError(e))
      ),
    [dump.id]
  )

  useEffect(() => {
    void load()
    return api.on('media:changed', (id) => {
      if (id === dump.id) void load()
    })
  }, [load, dump.id])

  // one was deleted while it was shown: show the one that took its place, or close
  const shown = open === null || !items?.length ? null : Math.min(open, items.length - 1)

  return (
    <section className="mac-card p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-[11.5px] font-semibold text-gray-500">
          {items?.length ? t('Photos & videos ({n})', { n: items.length }) : t('Photos & videos')}
        </h3>
        <div className="flex items-center gap-3">
          {add.busy && <Loader2 size={12} className="animate-spin text-brand-500" />}
          {!!items?.length && (
            <button
              className="text-[11.5px] font-medium text-brand-600 hover:underline"
              title={t("Open the dump's _media folder")}
              onClick={() => void api.openDumpMediaFolder(dump.id).catch(console.error)}
            >
              {t('Folder')}
            </button>
          )}
          <button
            className="text-[11.5px] font-medium text-brand-600 hover:underline disabled:opacity-45"
            disabled={add.busy}
            title={t('Copy photos and videos from this computer into the dump')}
            onClick={() => void addMedia(dump.id)}
          >
            {add.busy ? t('Adding…') : t('Add…')}
          </button>
        </div>
      </div>
      {items && items.length === 0 && (
        <p className="text-[12px] leading-snug text-gray-400">
          {tj(
            "None yet. Drop photos and videos on this page or click Add…, or take them with FloorPilot on a paired phone (Logs → this dump). They are kept in the dump's {folder} folder, so Export 7z takes them along and the agent can look at the photos.",
            { folder: <span className="font-mono">_media</span> }
          )}
        </p>
      )}
      {!!items?.length && (
        <div className="grid grid-cols-4 gap-1.5">
          {items.map((m, i) => (
            <Tile
              key={`${m.name}|${m.size}|${m.takenAt}`}
              dumpId={dump.id}
              m={m}
              onOpen={() => setOpen(i)}
            />
          ))}
        </div>
      )}
      {(error || add.note) && (
        <p className="mt-2 text-[11.5px] leading-snug text-red-600">{error || add.note}</p>
      )}
      {items && shown !== null && (
        <MediaViewer
          dumpId={dump.id}
          items={items}
          index={shown}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  )
}

function Tile({
  dumpId,
  m,
  onOpen
}: {
  dumpId: string
  m: DumpMedia
  onOpen: () => void
}): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  return (
    <button
      onClick={onOpen}
      title={`${m.name}\n${formatBytes(m.size)} · ${t('taken {date}', { date: new Date(m.takenAt).toLocaleString(dateLocale()) })}`}
      className="group relative aspect-square overflow-hidden rounded-[6px] bg-black/[0.05] ring-1 ring-black/[0.06] transition-shadow hover:ring-2 hover:ring-brand-500/60"
    >
      {failed ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-1 text-gray-400">
          {m.kind === 'video' ? <Film size={18} /> : <ImageIcon size={18} />}
          <span className="w-full truncate text-center text-[10px]">{m.name}</span>
        </div>
      ) : (
        <img
          src={mediaUrl(dumpId, m.name, true)}
          alt={m.name}
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
      {m.kind === 'video' && (
        <span className="absolute bottom-1 left-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/55 text-white">
          <Play size={10} fill="currentColor" />
        </span>
      )}
    </button>
  )
}

function ViewerButton({
  icon,
  children,
  onClick,
  title
}: {
  icon: React.ReactNode
  children: React.ReactNode
  onClick: () => void
  title?: string
}): React.JSX.Element {
  return (
    <button
      title={title}
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium text-white/85 transition-colors hover:bg-white/[0.12] hover:text-white"
    >
      {icon}
      {children}
    </button>
  )
}

/** One photo or video at a time, over the whole window: ← → between them, Esc closes. */
function MediaViewer({
  dumpId,
  items,
  index,
  onIndex,
  onClose
}: {
  dumpId: string
  items: DumpMedia[]
  index: number
  onIndex: (i: number) => void
  onClose: () => void
}): React.JSX.Element {
  const m = items[index]
  const key = `${m.name}|${m.size}|${m.takenAt}`
  // the file the player or image couldn't show, and why the last delete failed
  const [failed, setFailed] = useState('')
  const [error, setError] = useState('')
  const count = items.length
  const prev = index > 0 ? () => onIndex(index - 1) : undefined
  const next = index < count - 1 ? () => onIndex(index + 1) : undefined

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
      else if (e.key === 'ArrowRight' && index < count - 1) onIndex(index + 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, onIndex, index, count])

  const remove = async (): Promise<void> => {
    const ok = await api.confirm(
      t('Move {name} to {trash}?', { name: m.name, trash: trash() }),
      t('It is taken out of this log dump. You can restore it from {trash}.', { trash: trash() }),
      t('Move')
    )
    if (!ok) return
    setError('')
    await api.removeDumpMedia(dumpId, m.name).catch((e: unknown) => setError(ipcError(e)))
  }

  const stop = (e: React.MouseEvent): void => e.stopPropagation()
  const arrow =
    'absolute top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/[0.08] text-white/80 transition-colors hover:bg-white/[0.18] hover:text-white'

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-black/90 text-white backdrop-blur-sm"
      onClick={onClose}
    >
      <header className="flex items-center gap-2 px-4 py-2.5" onClick={stop}>
        <div className="min-w-0 flex-1">
          <div className="selectable truncate font-mono text-[13px]">{m.name}</div>
          <div className="text-[11.5px] text-white/55 tabular-nums">
            {t('{i} of {n}', { i: index + 1, n: items.length })} ·{' '}
            {m.kind === 'video' ? t('video') : t('photo')} · {formatBytes(m.size)} ·{' '}
            {t('taken {date}', { date: new Date(m.takenAt).toLocaleString(dateLocale()) })}
          </div>
        </div>
        <ViewerButton
          icon={<ExternalLink size={13} />}
          title={t("Open it in the system's viewer or player")}
          onClick={() => void api.openPath(m.path)}
        >
          {t('Open')}
        </ViewerButton>
        <ViewerButton icon={<FolderOpen size={13} />} onClick={() => void api.showItem(m.path)}>
          {t('Show in folder')}
        </ViewerButton>
        <ViewerButton icon={<Trash2 size={13} />} onClick={() => void remove()}>
          {t('Delete')}
        </ViewerButton>
        <button
          aria-label={t('Close')}
          title={t('Close (Esc)')}
          onClick={onClose}
          className="ml-1 flex h-8 w-8 items-center justify-center rounded-full text-white/80 hover:bg-white/[0.12] hover:text-white"
        >
          <X size={18} />
        </button>
      </header>
      {error && (
        <p className="px-4 pb-2 text-[12px] text-red-300" onClick={stop}>
          {error}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-6">
        {failed === key ? (
          <div
            className="flex flex-col items-center gap-3 text-center text-[13px] text-white/70"
            onClick={stop}
          >
            {m.kind === 'video' ? <Film size={34} /> : <ImageIcon size={34} />}
            <p>
              {m.kind === 'video'
                ? t("This video can't be shown here (its format or codec isn't one the app plays).")
                : t(
                    "This photo can't be shown here (its format or codec isn't one the app plays)."
                  )}
            </p>
            <ViewerButton
              icon={<ExternalLink size={13} />}
              onClick={() => void api.openPath(m.path)}
            >
              {m.kind === 'video'
                ? t("Open in the system's player")
                : t("Open in the system's viewer")}
            </ViewerButton>
          </div>
        ) : m.kind === 'photo' ? (
          <img
            key={key}
            src={mediaUrl(dumpId, m.name)}
            alt={m.name}
            draggable={false}
            onClick={stop}
            onError={() => setFailed(key)}
            className="max-h-full max-w-full object-contain shadow-2xl"
          />
        ) : (
          <video
            key={key}
            src={mediaUrl(dumpId, m.name)}
            controls
            autoPlay
            onClick={stop}
            onError={() => setFailed(key)}
            className="max-h-full max-w-full bg-black shadow-2xl"
          />
        )}
        {prev && (
          <button
            aria-label={t('Previous')}
            className={cx(arrow, 'left-3')}
            onClick={(e) => {
              stop(e)
              prev()
            }}
          >
            <ChevronLeft size={22} />
          </button>
        )}
        {next && (
          <button
            aria-label={t('Next')}
            className={cx(arrow, 'right-3')}
            onClick={(e) => {
              stop(e)
              next()
            }}
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>
    </div>,
    document.body
  )
}
