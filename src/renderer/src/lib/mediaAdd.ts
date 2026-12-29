// Copying photos and videos into a dump from this computer (Add… on its card, or dropped on the Log
// dumps page), and what the dump's card shows about it.

import { api } from './hooks'
import { ipcError } from './format'
import { t } from './i18n'
import { storeOf, useStored } from './store'

export interface AddState {
  busy: boolean
  /** What was skipped, or what went wrong. */
  note: string
}

const adding = storeOf<AddState>({ busy: false, note: '' })

/** Copies `paths`, or the ones chosen in a file dialog, into the dump. */
export async function addMedia(dumpId: string, paths?: string[]): Promise<void> {
  adding.set(dumpId, { busy: true, note: '' })
  try {
    const r = await api.addDumpMedia(dumpId, paths)
    adding.set(dumpId, {
      busy: false,
      note: r.skipped.length
        ? t('Not added (not a photo or video, or already in this dump): {files}', {
            files: r.skipped.join(', ')
          })
        : ''
    })
  } catch (e) {
    adding.set(dumpId, { busy: false, note: ipcError(e) })
  }
}

/** Whether files are being copied into the dump, and what to tell about the last time. */
export const useAddState = (dumpId: string): AddState => useStored(adding, dumpId)
