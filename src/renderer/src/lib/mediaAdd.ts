// Copying photos and videos into a dump from this computer (Add… on its card, or dropped on the Log
// dumps page), and what the dump's card shows about it.

import { useSyncExternalStore } from 'react'
import { api } from './hooks'

export const ipcError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    ''
  )

export interface AddState {
  busy: boolean
  /** What was skipped, or what went wrong. */
  note: string
}

const IDLE: AddState = { busy: false, note: '' }
const states = new Map<string, AddState>()
const listeners = new Set<() => void>()

function set(dumpId: string, state: AddState): void {
  states.set(dumpId, state)
  for (const l of listeners) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Copies `paths`, or the ones chosen in a file dialog, into the dump. */
export async function addMedia(dumpId: string, paths?: string[]): Promise<void> {
  set(dumpId, { busy: true, note: '' })
  try {
    const r = await api.addDumpMedia(dumpId, paths)
    set(dumpId, {
      busy: false,
      note: r.skipped.length
        ? `Not added (not a photo or video, or already in this dump): ${r.skipped.join(', ')}`
        : ''
    })
  } catch (e) {
    set(dumpId, { busy: false, note: ipcError(e) })
  }
}

/** Whether files are being copied into the dump, and what to tell about the last time. */
export function useAddState(dumpId: string): AddState {
  return useSyncExternalStore(subscribe, () => states.get(dumpId) ?? IDLE)
}
