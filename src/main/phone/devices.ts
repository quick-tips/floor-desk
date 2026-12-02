// Phones paired with the phone link (data/phone-devices.json). Each has its own 32-byte key, which
// only the phone (from the pairing QR code) and this computer know; it is stored encrypted with
// Electron safeStorage (Windows DPAPI / macOS Keychain), like the VOS passwords.

import { safeStorage } from 'electron'
import { randomBytes } from 'crypto'
import { join } from 'path'
import type { PhoneDevice } from '../../shared/phone'
import { broadcast, nowIso, paths, readJson, writeJson } from '../util'

interface StoredDevice extends PhoneDevice {
  /** The key, encrypted with safeStorage, base64. */
  key: string
}

/** A pairing code nobody used is dropped after this long. */
const PAIRING_TTL_MS = 15 * 60e3
/** lastSeenAt is written at most this often per device. */
const SEEN_WRITE_MS = 60e3

const file = (): string => join(paths.data, 'phone-devices.json')

let devices: StoredDevice[] | null = null
const keys = new Map<string, Buffer>()

async function load(): Promise<StoredDevice[]> {
  if (devices) return devices
  const stored = await readJson<{ devices?: StoredDevice[] } | null>(file(), null)
  devices = (stored?.devices ?? []).filter((d) => d && typeof d.id === 'string' && d.key)
  return devices
}

async function save(): Promise<void> {
  await writeJson(file(), { devices: devices ?? [] })
  broadcast('phone:changed')
}

const publicOf = (d: StoredDevice): PhoneDevice => {
  const { key: _key, ...rest } = d
  void _key
  return rest
}

/** Paired phones, and pairing codes still waiting for their phone. */
export async function listDevices(): Promise<PhoneDevice[]> {
  const all = await load()
  const now = Date.now()
  const stale = all.filter((d) => !d.pairedAt && now - Date.parse(d.createdAt) > PAIRING_TTL_MS)
  if (stale.length) {
    devices = all.filter((d) => !stale.includes(d))
    for (const d of stale) keys.delete(d.id)
    await save()
  }
  return (devices ?? []).map(publicOf)
}

/** A new device and its key, for a pairing QR code; it counts as paired once the phone calls in. */
export async function createPending(): Promise<{ device: PhoneDevice; key: Buffer }> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error("This computer can't encrypt the pairing key, so no phone can be paired")
  }
  const all = await load()
  const key = randomBytes(32)
  const d: StoredDevice = {
    id: randomBytes(8).toString('hex'),
    name: 'Phone',
    createdAt: nowIso(),
    key: (await safeStorage.encryptStringAsync(key.toString('base64'))).toString('base64')
  }
  all.push(d)
  keys.set(d.id, key)
  await save()
  return { device: publicOf(d), key }
}

/** The device's key; null for an unknown device or an expired pairing code. */
export async function keyOf(id: string): Promise<Buffer | null> {
  const d = (await load()).find((x) => x.id === id)
  if (!d) return null
  if (!d.pairedAt && Date.now() - Date.parse(d.createdAt) > PAIRING_TTL_MS) return null
  const cached = keys.get(id)
  if (cached) return cached
  try {
    const b64 = (await safeStorage.decryptStringAsync(Buffer.from(d.key, 'base64'))).result
    const key = Buffer.from(b64, 'base64')
    if (key.length !== 32) return null
    keys.set(id, key)
    return key
  } catch {
    return null
  }
}

/** A sealed request from the device arrived: it is paired from now on. */
export async function markSeen(
  id: string,
  name: string | undefined,
  address: string
): Promise<void> {
  const d = (await load()).find((x) => x.id === id)
  if (!d) return
  const now = Date.now()
  const first = !d.pairedAt
  const cleanName = name?.trim().slice(0, 60)
  const renamed = !!cleanName && cleanName !== d.name
  const moved = address !== d.lastAddress
  const due = !d.lastSeenAt || now - Date.parse(d.lastSeenAt) > SEEN_WRITE_MS
  if (first) d.pairedAt = nowIso()
  if (cleanName) d.name = cleanName
  d.lastAddress = address
  d.lastSeenAt = nowIso()
  if (first || renamed || moved || due) await save()
}

export async function removeDevice(id: string): Promise<void> {
  const all = await load()
  devices = all.filter((d) => d.id !== id)
  keys.delete(id)
  if (devices.length !== all.length) await save()
}
