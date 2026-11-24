import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Download, FolderOpen, Image, Loader2 } from 'lucide-react'
import type { VosLogModules, VosLogTarget } from '../../../shared/types'
import { msToWall, wallToMs } from '../../../shared/vos'
import { Button, Modal } from './ui'
import { cx, inputBase } from '../lib/cls'
import { api } from '../lib/hooks'
import { formatBytes } from '../lib/format'

const ipcError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

type Progress =
  | { state: 'busy'; got: number; total: number }
  | { state: 'done'; file: string; bytes: number }
  | { state: 'error'; error: string }

/**
 * The Robot Logs app's Download: the robot's own logs from `minutes` (1–15, default 15) before to
 * after a time, for the chosen modules (all by default), saved into the Downloads folder.
 */
export default function RobotLogsDialog({
  target,
  label,
  at,
  onClose
}: {
  target: VosLogTarget
  /** Robot code or IP. */
  label: string
  /** Wall time "YYYY-MM-DD HH:mm:ss". */
  at: string
  onClose: () => void
}): React.JSX.Element {
  const [time, setTime] = useState(at.slice(0, 19))
  const [minutes, setMinutes] = useState(15)
  const [mods, setMods] = useState<VosLogModules | null>(null)
  const [modsError, setModsError] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState<Progress | null>(null)
  const key = `logs|${label}|${time}|${minutes}`

  // by value: callers pass a fresh object on every render
  const { no: targetNo, ip: targetIp } = target
  useEffect(() => {
    let live = true
    api
      .vosLogModules({ no: targetNo, ip: targetIp })
      .then((m) => {
        if (!live) return
        setMods(m)
        setPicked(new Set(m.groups.flatMap((g) => g.items.map((i) => i.value))))
      })
      .catch((e) => {
        if (live) setModsError(ipcError(e))
      })
    return () => {
      live = false
    }
  }, [targetNo, targetIp])

  useEffect(
    () =>
      api.on('vos:download', (k, got, total) => {
        if (k === key)
          setProgress((p) =>
            p?.state === 'busy' ? { state: 'busy', got: got as number, total: total as number } : p
          )
      }),
    [key]
  )

  const mid = wallToMs(time)
  const all = mods?.groups.flatMap((g) => g.items.map((i) => i.value)) ?? []
  const toggle = (values: string[], on: boolean): void => {
    const next = new Set(picked)
    for (const v of values) {
      if (on) next.add(v)
      else next.delete(v)
    }
    setPicked(next)
  }

  const download = async (): Promise<void> => {
    setProgress({ state: 'busy', got: 0, total: 0 })
    try {
      const d = await api.vosDownloadRobotLogs({
        ...(mods ? { no: mods.no } : target),
        label,
        at: time,
        minutes,
        modules: all.filter((v) => picked.has(v)),
        key
      })
      setProgress({ state: 'done', file: d.file, bytes: d.bytes })
    } catch (e) {
      setProgress({ state: 'error', error: ipcError(e) })
    }
  }

  const busy = progress?.state === 'busy'
  // portal: opened from inside an event card, which may re-render or scroll away
  return createPortal(
    <Modal
      title={`Download logs · ${label}`}
      onClose={() => !busy && onClose()}
      footer={
        <>
          {progress?.state === 'busy' && (
            <span className="mr-auto flex items-center gap-1.5 text-xs text-slate-400">
              <Loader2 size={12} className="animate-spin" />
              {progress.got
                ? `${formatBytes(progress.got)}${progress.total ? ` of ${formatBytes(progress.total)}` : ''}`
                : 'VOS is collecting the logs from the robot…'}
            </span>
          )}
          {progress?.state === 'done' && (
            <button
              className="mr-auto flex items-center gap-1 text-xs text-sky-400 hover:underline"
              onClick={() => void api.showItem(progress.file)}
            >
              <FolderOpen size={12} /> Saved ({formatBytes(progress.bytes)}) — show
            </button>
          )}
          {progress?.state === 'error' && (
            <span className="mr-auto flex max-w-md items-center gap-1 truncate text-xs text-rose-300 selectable">
              <AlertTriangle size={12} className="shrink-0" />
              {progress.error}
            </span>
          )}
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            icon={<Download size={14} />}
            disabled={busy || !mods || picked.size === 0 || mid === null}
            onClick={() => void download()}
          >
            Download
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <label className="block space-y-1">
          <span className="block text-xs font-medium uppercase tracking-wide text-slate-400">
            Time
          </span>
          <input
            type="datetime-local"
            step={1}
            disabled={busy}
            className={cx(inputBase, 'w-64 [color-scheme:dark]')}
            value={time.replace(' ', 'T')}
            onChange={(e) => {
              const v = e.target.value.replace('T', ' ')
              if (v) setTime(v.length === 16 ? `${v}:00` : v.slice(0, 19))
            }}
          />
        </label>
        <div className="space-y-1">
          <span className="block text-xs font-medium uppercase tracking-wide text-slate-400">
            Before and after: {minutes} min
          </span>
          <input
            type="range"
            min={1}
            max={15}
            value={minutes}
            disabled={busy}
            className="w-full accent-sky-500"
            onChange={(e) => setMinutes(Number(e.target.value))}
          />
          {mid !== null && (
            <span className="block text-xs text-slate-400 tabular-nums">
              {msToWall(mid - minutes * 60e3)} – {msToWall(mid + minutes * 60e3)}
            </span>
          )}
        </div>
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-xs font-medium uppercase tracking-wide text-slate-400">
              Modules {mods && `(${picked.size} of ${all.length})`}
            </span>
            <button className="text-xs text-sky-400" onClick={() => toggle(all, true)}>
              All
            </button>
            <button className="text-xs text-sky-400" onClick={() => toggle(all, false)}>
              None
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            VOS always adds the robot&apos;s parameters and version info.
          </p>
          {modsError && <p className="text-xs text-rose-300 selectable">{modsError}</p>}
          {!mods && !modsError && (
            <p className="flex items-center gap-1.5 text-xs text-slate-500">
              <Loader2 size={12} className="animate-spin" /> Loading the robot&apos;s modules…
            </p>
          )}
          {mods && (
            <div className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-slate-800 p-2">
              {mods.groups.map((g) => {
                const values = g.items.map((i) => i.value)
                const n = values.filter((v) => picked.has(v)).length
                return (
                  <div key={g.label}>
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-200">
                      <input
                        type="checkbox"
                        checked={n === values.length}
                        ref={(el) => {
                          if (el) el.indeterminate = n > 0 && n < values.length
                        }}
                        onChange={(e) => toggle(values, e.target.checked)}
                      />
                      {g.label} ({n}/{values.length})
                    </label>
                    <div className="mt-1 grid grid-cols-2 gap-x-3 pl-5">
                      {g.items.map((i) => (
                        <label
                          key={i.value}
                          className="flex min-w-0 items-center gap-1.5 text-xs text-slate-300"
                          title={i.value}
                        >
                          <input
                            type="checkbox"
                            checked={picked.has(i.value)}
                            onChange={(e) => toggle([i.value], e.target.checked)}
                          />
                          <span className="truncate">{i.label}</span>
                          {i.image && <Image size={11} className="shrink-0 text-amber-400" />}
                        </label>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>,
    document.body
  )
}
