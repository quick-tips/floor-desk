import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronsUpDown, Globe, MapPin, SlidersHorizontal } from 'lucide-react'
import { ALL_LOCATIONS, type Dump, type Settings } from '../../../shared/types'
import { cx } from '../lib/cls'
import { activeLocationOf, api } from '../lib/hooks'
import { useNav } from '../lib/nav'

/**
 * Location picker at the top of the sidebar: switch between configured locations, view all
 * locations together, or jump to the Locations management page.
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
  const label = isAll ? 'All locations' : (active?.name ?? 'Loading…')

  const choose = async (id: string): Promise<void> => {
    setOpen(false)
    if (!settings || settings.activeLocationId === id) return
    await api.setActiveLocation(id)
  }

  return (
    <div ref={rootRef} className="relative px-2 pb-3">
      <button
        type="button"
        disabled={!settings}
        onClick={() => setOpen((v) => !v)}
        title={isAll ? 'Showing all locations' : `Active location: ${label}`}
        className={cx(
          'flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors',
          open
            ? 'border-white/25 bg-white/15 text-white'
            : 'border-white/10 bg-white/5 text-white/90 hover:border-white/20 hover:bg-white/10'
        )}
      >
        {isAll ? (
          <Globe size={14} className="shrink-0 text-brand-400" />
        ) : (
          <MapPin size={14} className="shrink-0 text-brand-400" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-white/50" />
      </button>

      {open && settings && (
        <div className="absolute left-2 right-2 top-full z-50 mt-1 overflow-hidden rounded-md border border-gray-200 bg-white py-1 text-gray-800 shadow-xl">
          <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Location
          </div>
          <div className="max-h-60 overflow-y-auto">
            {settings.locations.map((loc) => {
              const selected = !isAll && active?.id === loc.id
              const n = counts.get(loc.id) ?? 0
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => void choose(loc.id)}
                  className={cx(
                    'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs',
                    selected ? 'bg-brand-50 font-medium text-brand-700' : 'hover:bg-gray-100'
                  )}
                >
                  <span className="flex w-3.5 shrink-0 items-center justify-center">
                    {selected && <Check size={13} className="text-brand-600" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{loc.name}</span>
                  <span className="shrink-0 text-[11px] text-gray-400 tabular-nums">{n}</span>
                </button>
              )
            })}
          </div>
          <div className="my-1 border-t border-gray-100" />
          <button
            type="button"
            onClick={() => void choose(ALL_LOCATIONS)}
            className={cx(
              'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs',
              isAll ? 'bg-brand-50 font-medium text-brand-700' : 'hover:bg-gray-100'
            )}
          >
            <span className="flex w-3.5 shrink-0 items-center justify-center">
              {isAll ? (
                <Check size={13} className="text-brand-600" />
              ) : (
                <Globe size={12} className="text-gray-400" />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">All locations</span>
            <span className="shrink-0 text-[11px] text-gray-400 tabular-nums">{dumps.length}</span>
          </button>
          <div className="my-1 border-t border-gray-100" />
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              go({ page: 'locations', locationId: active?.id })
            }}
            className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-gray-600 hover:bg-gray-100 hover:text-gray-900"
          >
            <SlidersHorizontal size={12} className="w-3.5 shrink-0 text-gray-400" />
            <span>Manage locations…</span>
          </button>
        </div>
      )}
    </div>
  )
}
