// The phone link: paired phones reach this app over the network (the same Wi-Fi, or Tailscale)
// to use the robots through this computer's VOS login and to start Download & analyze.
//
// Off until turned on in Settings → Phone link. It then listens on every network of this computer
// (Settings.phonePort), and answers only sealed requests (src/shared/phone.ts): a request that
// doesn't open under a paired phone's key gets 401 and nothing else, so the port tells nobody else
// what it is. Plain HTTP on purpose: the phone app would have to be built with a certificate to
// trust, and the sealing already keeps the messages private and unforgeable.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "http";
import { hostname, networkInterfaces } from "os";
import type { PhoneLinkStatus, PhoneRequest } from "../../shared/phone";
import { PHONE_PROTOCOL } from "../../shared/phone";
import { getSettings } from "../settings";
import { broadcast, errMsg, mainEvents } from "../util";
import { createPending, keyOf, listDevices, markSeen, removeDevice } from "./devices";
import { open, seal } from "./envelope";
import { dispatch } from "./methods";
import { closeAllCameras } from "./camera";
import { dropUploads, rescueStaged } from "../media";
import { closeAll } from "./robotLink";
import { t } from "../../shared/i18n";

/** Requests are small, except media.chunk: a piece of a photo or video, about 0.93 MB sealed. */
const MAX_BODY = 1.25 * 1024 * 1024
/** Requests stamped further than this from this computer's clock are refused. */
const MAX_SKEW_MS = 5 * 60e3

let server: Server | null = null
let listening = { port: 0, ok: false, error: undefined as string | undefined }
/** Request ids seen in the last MAX_SKEW_MS * 2, against replays. */
const seen = new Map<string, number>()

function reply(res: ServerResponse, status: number, body?: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(body === undefined ? '' : JSON.stringify(body))
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        reject(new Error('too large'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

const isRequest = (v: unknown): v is PhoneRequest => {
  const r = v as PhoneRequest
  return (
    !!r &&
    typeof r === 'object' &&
    typeof r.id === 'string' &&
    r.id.length >= 8 &&
    r.id.length <= 64 &&
    typeof r.t === 'number' &&
    typeof r.m === 'string'
  )
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // a web page could post here too: refuse anything a browser sends on a page's behalf
  if (req.method !== 'POST' || (req.url ?? '') !== '/rpc' || req.headers.origin !== undefined) {
    reply(res, 404)
    return
  }
  let envelope: { v?: unknown; d?: unknown; n?: unknown; c?: unknown }
  try {
    envelope = JSON.parse(await readBody(req))
  } catch {
    reply(res, 400)
    return
  }
  const { d, n, c } = envelope ?? {}
  if (
    envelope?.v !== PHONE_PROTOCOL ||
    typeof d !== 'string' ||
    typeof n !== 'string' ||
    typeof c !== 'string'
  ) {
    reply(res, 400)
    return
  }
  const key = /^[0-9a-f]{16}$/.test(d) ? await keyOf(d) : null
  let msg: unknown
  try {
    if (!key) throw new Error('unknown device')
    msg = open(key, d, 'req', n, c)
  } catch {
    reply(res, 401)
    return
  }
  if (!isRequest(msg)) {
    reply(res, 400)
    return
  }
  const now = Date.now()
  if (Math.abs(now - msg.t) > MAX_SKEW_MS || seen.has(`${d}|${msg.id}`)) {
    // a replay, or a clock far off: the phone shows this
    reply(res, 200, seal(key!, d, 'res', { id: msg.id, ok: false, e: 'clock' }))
    return
  }
  seen.set(`${d}|${msg.id}`, now)
  void markSeen(d, msg.name, (req.socket.remoteAddress ?? '').replace(/^::ffff:/, ''))
  let answer: unknown
  try {
    answer = { id: msg.id, ok: true, r: (await dispatch(msg.m, msg.p, d)) ?? null }
  } catch (e) {
    answer = { id: msg.id, ok: false, e: errMsg(e) }
  }
  reply(res, 200, seal(key!, d, 'res', answer))
}

setInterval(() => {
  const cutoff = Date.now() - MAX_SKEW_MS * 2
  for (const [k, at] of seen) if (at < cutoff) seen.delete(k)
}, 60e3).unref()

function stop(): Promise<void> {
  closeAll()
  closeAllCameras()
  const s = server
  server = null
  listening = { port: 0, ok: false, error: undefined }
  if (!s) return Promise.resolve()
  return new Promise((resolve) => {
    s.close(() => resolve())
    s.closeAllConnections()
  })
}

let applying: Promise<void> = Promise.resolve()

/** Starts, restarts or stops the phone link as Settings say (one change at a time). */
function applyPhoneLink(): Promise<void> {
  applying = applying.then(apply, apply)
  return applying
}

async function apply(): Promise<void> {
  const s = await getSettings()
  if (!s.phoneLink) {
    if (server) {
      await stop()
      broadcast('phone:changed')
    }
    return
  }
  if (server && listening.port === s.phonePort && listening.ok) return
  await stop()
  const port = s.phonePort
  const srv = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) reply(res, 500)
      else res.end()
    })
  })
  srv.requestTimeout = 75e3
  server = srv
  await new Promise<void>((resolve) => {
    srv.once('error', (e: NodeJS.ErrnoException) => {
      listening = {
        port,
        ok: false,
        error:
          e.code === 'EADDRINUSE'
            ? t('Port {port} is in use by another program: choose another port', { port })
            : e.message
      }
      if (server === srv) server = null
      resolve()
    })
    srv.listen(port, '0.0.0.0', () => {
      listening = { port, ok: true, error: undefined }
      resolve()
    })
  })
  broadcast('phone:changed')
}

/** This computer's IPv4 addresses a phone can try: LAN first, then Tailscale. */
function addresses(): PhoneLinkStatus['addresses'] {
  const out: PhoneLinkStatus['addresses'] = []
  for (const [name, list] of Object.entries(networkInterfaces())) {
    // virtual switches for WSL, Hyper-V, Docker and VMs are not reachable from a phone
    if (/vEthernet|VirtualBox|VMware|Hyper-V|docker|WSL|Loopback/i.test(name)) continue
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue
      out.push({ address: a.address, network: name, tailscale: /tailscale/i.test(name) })
    }
  }
  return out.sort((a, b) => Number(a.tailscale) - Number(b.tailscale))
}

export async function phoneLinkStatus(): Promise<PhoneLinkStatus> {
  const s = await getSettings()
  return {
    enabled: s.phoneLink,
    port: s.phonePort,
    listening: !!server && listening.ok,
    error: s.phoneLink ? listening.error : undefined,
    pcName: hostname(),
    addresses: addresses(),
    devices: await listDevices()
  }
}

/** A new device's pairing code, for the QR code Settings shows. */
export async function pairPhone(): Promise<{ deviceId: string; code: string }> {
  const s = await getSettings()
  if (!s.phoneLink || !listening.ok) throw new Error(t('Turn the phone link on first'))
  const { device, key } = await createPending()
  const q = new URLSearchParams({
    v: String(PHONE_PROTOCOL),
    d: device.id,
    k: key.toString('base64url'),
    p: String(s.phonePort),
    h: addresses()
      .map((a) => a.address)
      .join(','),
    n: hostname()
  })
  return { deviceId: device.id, code: `rlaphone://pair?${q}` }
}

/** Forgets a phone (or a pairing code nobody used) and ends its robot sessions, cameras and uploads. */
export async function forgetPhone(id: string): Promise<void> {
  closeAll(id)
  closeAllCameras(id)
  dropUploads(id)
  await removeDevice(id)
}

export function initPhoneLink(): void {
  mainEvents.on('settings:changed', () => void applyPhoneLink())
  void applyPhoneLink()
  // photos sent for downloads that ended when the app did: into Downloads
  void rescueStaged().catch(() => undefined)
}
