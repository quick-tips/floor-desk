import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronsUpDown, Globe, MapPin, SlidersHorizontal } from "lucide-react";
import { ALL_LOCATIONS, type Dump, type Settings } from "../../../shared/types";
import { cx } from "../lib/cls";
import { activeLocationOf, api } from "../lib/hooks";
import { useNav } from "../lib/nav";
import { t } from "../lib/i18n";

/**
 * Location picker at the top of the sidebar: switch between the locations (each one VOS server,
 * named after its VOS project), view all locations together, or jump to the Locations page.
 */
export default function LocationSwitcher({
  settings,
  dumps
}: {
  settings: Settings | null
  dumps: Dump[]
}): React.JSX.Element {
  const { go } = useNav()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (e: MouseEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const d of dumps) m.set(d.locationId, (m.get(d.locationId) ?? 0) + 1)
    return m
  }, [dumps])

  const isAll = settings?.activeLocationId === ALL_LOCATIONS
  const active = activeLocationOf(settings)
  const label = isAll ? t('All locations') : (active?.name ?? t('Loading…'))

  const choose = async (id: string): Promise<void> => {
    setOpen(false)
    if (!settings || settings.activeLocationId === id) return
    await api.setActiveLocation(id)
  }

  return (
    <div ref={rootRef} className="relative px-2.5 pb-3">
      <button
        type="button"
        disabled={!settings}
        onClick={() => setOpen((v) => !v)}
        title={isAll ? t('Showing all locations') : t('Active location: {name}', { name: label })}
        className={cx(
          'flex w-full items-center gap-2 rounded-[8px] border px-2.5 py-1.5 text-left text-[12.5px] transition-[background-color,border-color,box-shadow]',
          open
            ? 'border-brand-500/50 bg-white text-gray-900 shadow-[0_0_0_3px_rgba(245,108,0,0.16)]'
            : 'border-black/[0.09] bg-white/85 text-gray-800 shadow-[0_0.5px_1px_rgba(0,0,0,0.06)] hover:bg-white'
        )}
      >
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-brand-500/[0.11] text-brand-600">
          {isAll ? <Globe size={12} /> : <MapPin size={12} />}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-gray-400" />
      </button>

      {open && settings && (
        <div className="mac-popover absolute left-2.5 right-2.5 top-full z-50 mt-1.5 overflow-hidden rounded-[10px] bg-white/[0.96] p-1 text-gray-800 backdrop-blur-2xl">
          <div className="px-2 py-1 text-[10.5px] font-semibold tracking-[0.02em] text-gray-400">
            {t('Location')}
          </div>
          <div className="max-h-60 space-y-0.5 overflow-y-auto">
            {settings.locations.map((loc) => {
              const selected = !isAll && active?.id === loc.id
              const n = counts.get(loc.id) ?? 0
              const server = loc.vosServer.trim()
              return (
                <button
                  key={loc.id}
                  type="button"
                  title={[loc.name, loc.vosProjectCode, server].filter(Boolean).join(' · ')}
                  onClick={() => void choose(loc.id)}
                  className={cx(
                    'flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12.5px] transition-colors',
                    selected
                      ? 'bg-brand-500/[0.12] font-medium text-brand-700'
                      : 'text-gray-800 hover:bg-black/[0.05]'
                  )}
                >
                  <span className="flex w-3.5 shrink-0 items-center justify-center">
                    {selected && <Check size={13} strokeWidth={2.3} className="text-brand-600" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{loc.name}</span>
                    {server && (
                      <span className="block truncate font-mono text-[10.5px] font-normal text-gray-400">
                        {server}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-gray-400 tabular-nums">{n}</span>
                </button>
              )
            })}
          </div>
          <div className="my-1 border-t border-black/[0.07]" />
          <button
            type="button"
            onClick={() => void choose(ALL_LOCATIONS)}
            className={cx(
              'flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12.5px] transition-colors',
              isAll
                ? 'bg-brand-500/[0.12] font-medium text-brand-700'
                : 'text-gray-800 hover:bg-black/[0.05]'
            )}
          >
            <span className="flex w-3.5 shrink-0 items-center justify-center">
              {isAll ? (
                <Check size={13} strokeWidth={2.3} className="text-brand-600" />
              ) : (
                <Globe size={12} className="text-gray-400" />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">{t('All locations')}</span>
            <span className="shrink-0 text-[11px] text-gray-400 tabular-nums">{dumps.length}</span>
          </button>
          <div className="my-1 border-t border-black/[0.07]" />
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              go({ page: 'locations', locationId: active?.id })
            }}
            className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12.5px] text-gray-600 transition-colors hover:bg-black/[0.05] hover:text-gray-900"
          >
            <SlidersHorizontal size={12} className="w-3.5 shrink-0 text-gray-400" />
            <span>{t('Manage locations…')}</span>
          </button>
        </div>
      )}
    </div>
  )
}
