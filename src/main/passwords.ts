// Passwords saved for locations, a file for each kind (VOS, FloorPicks), encrypted for the user
// signed in to this computer (its Keychain on macOS).

import { safeStorage } from 'electron'
import { promises as fsp } from 'fs'
import { join } from 'path'
import { t } from '../shared/i18n'
import { DEFAULT_LOCATION_ID } from './settings'
import { isRec, paths, readJson, writeJson } from './util'

interface Stored {
  /** Encrypted, base64, by location id. */
  passwords?: Record<string, string>
  /** The one password of versions with a single location. */
  password?: string
}

export interface PasswordStore {
  /** A location's password; '' without one, or when it can't be decrypted here. */
  get(locationId: string): Promise<string>
  /** Saves a location's password; '' forgets it. */
  set(locationId: string, password: string): Promise<void>
}

/** The passwords kept in `name`, in the app's data folder. */
export function passwordStore(name: string): PasswordStore {
  const file = (): string => join(paths.data, name)

  async function readAll(): Promise<Record<string, string>> {
    const stored = await readJson<Stored | null>(file(), null)
    if (isRec(stored?.passwords))
      return Object.fromEntries(
        Object.entries(stored.passwords).filter(([, v]) => v && typeof v === 'string')
      )
    return stored?.password ? { [DEFAULT_LOCATION_ID]: stored.password } : {}
  }

  return {
    async get(locationId) {
      const encoded = (await readAll())[locationId]
      if (!encoded) return ''
      try {
        return (await safeStorage.decryptStringAsync(Buffer.from(encoded, 'base64'))).result
      } catch {
        return ''
      }
    },

    async set(locationId, password) {
      const all = await readAll()
      if (password) {
        if (!(await safeStorage.isAsyncEncryptionAvailable()))
          throw new Error(t("This computer can't encrypt the password, so it was not saved"))
        all[locationId] = (await safeStorage.encryptStringAsync(password)).toString('base64')
      } else {
        if (!(locationId in all)) return
        delete all[locationId]
      }
      if (Object.keys(all).length) await writeJson(file(), { passwords: all } satisfies Stored)
      else await fsp.rm(file(), { force: true })
    }
  }
}
