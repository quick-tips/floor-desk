// The phone link's sealed messages (see src/shared/phone.ts): AES-256-GCM under the pairing key, as
// FloorPilot seals them with @noble/ciphers' gcm (floor-pilot/src/link/crypto.ts). Not
// ChaCha20-Poly1305: Electron's Node is built on BoringSSL, whose createCipheriv doesn't offer it.

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'
import { PHONE_PROTOCOL } from '../../shared/phone'

export type Direction = 'req' | 'res'

const TAG = 16

/** Additional data: binds a message to its device and direction (an answer can't pass as a request). */
const aad = (deviceId: string, dir: Direction): Buffer =>
  Buffer.from(`rla-phone/${PHONE_PROTOCOL}/${deviceId}/${dir}`, 'utf8')

export function seal(
  key: Buffer,
  deviceId: string,
  dir: Direction,
  value: unknown
): { n: string; c: string } {
  const nonce = randomBytes(12)
  const plain = Buffer.from(JSON.stringify(value), 'utf8')
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG })
  cipher.setAAD(aad(deviceId, dir))
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  return { n: nonce.toString('base64'), c: body.toString('base64') }
}

/** The sealed value; throws when it was not sealed with this key, device and direction. */
export function open(key: Buffer, deviceId: string, dir: Direction, n: string, c: string): unknown {
  const nonce = Buffer.from(n, 'base64')
  const body = Buffer.from(c, 'base64')
  if (nonce.length !== 12 || body.length < TAG) throw new Error('Malformed message')
  const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG })
  const sealed = body.subarray(0, body.length - TAG)
  decipher.setAAD(aad(deviceId, dir))
  decipher.setAuthTag(body.subarray(body.length - TAG))
  const plain = Buffer.concat([decipher.update(sealed), decipher.final()])
  return JSON.parse(plain.toString('utf8'))
}
