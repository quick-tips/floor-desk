// Robot cameras for the phone link: a robot's IPU camera picture, kept here for a phone that can't
// reach VOS itself (Expo Go, which can't trust VOS's self-signed certificate, or a phone off the
// site network). What VOS's IPU debug page does (appui/ipu, its simple-ipu page, which is also the
// Standalone Tool's "IPU Image"); FloorPilot does the same itself for its own VOS sites
// (floor-pilot/src/vos/camera.ts):
//
//   GET /proxy/agvproxy/agent/ui/camera?ip=<robot>&port=8080        -> {ipu: [1, 2, 3], qrlocation: [1, 2, 3]}
//   GET /proxy/agvproxy/agent/<src>/calib_set_camera/<type>?…       -> {rst: 1} (else {msg})
//   WS  /agent/ui/ws?src=<src>&data_hz=10&cam_type=<type>&ip=<robot>&port=8080&img_quality=90&token=…
//       Binary messages are JPEG frames; text messages are the agent's own news. The page sends
//       {cmd: "sub", req: {src, data_hz, cam_type, img_quality}} again every minute, and
//       {cmd: "unsub"} then "sub" to switch cameras.
//   GET /proxy/agvproxy/agent/qrlocation/exit_decode_mode?…          when leaving a side camera
//
// <src> is "ipu" (1 down, 2 up, 3 up with the rack lifted) or "qrlocation" (1 left, 2 right, 3 long).
// The phone asks for the newest frame (camera.frame), and the answer waits up to a second for one,
// so frames reach it about as soon as they come. A stream the phone stops asking about for 10 s is
// closed.

import { randomBytes } from "crypto";
import { isIP } from "net";
import WebSocket from "ws";
import type { PhoneCamera, PhoneCameraFrame } from "../../shared/phone";
import * as vos from "../vos";
import { openVosSocket } from "./robotLink";

/** As VOS's page asks: 10 frames a second, JPEG quality 90. */
const DATA_HZ = 10
const IMG_QUALITY = 90
const RENEW_MS = 60e3
const RETRY_MS = 1500
const IDLE_MS = 10e3
/** camera.frame waits this long for a new frame before answering without one. */
const WAIT_MS = 1000

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface Stream {
  id: string
  owner: string
  locationId: string
  ip: string
  camera: PhoneCamera
  ws: WebSocket | null
  state: PhoneCameraFrame['state']
  error?: string
  note?: string
  jpeg: Buffer | null
  seq: number
  at: number
  touchedAt: number
  closed: boolean
  failures: number
  retry: NodeJS.Timeout | null
  renew: NodeJS.Timeout | null
  /** camera.frame calls waiting for the next frame. */
  waiting: Set<() => void>
}

const streams = new Map<string, Stream>()
let sweeper: NodeJS.Timeout | null = null

function sweep(): void {
  const now = Date.now()
  for (const s of [...streams.values()]) if (now - s.touchedAt > IDLE_MS) close(s)
  if (!streams.size && sweeper) {
    clearInterval(sweeper)
    sweeper = null
  }
}

/** The agent's {rst: 1}, or its reason. */
function check(answer: unknown, fallback: string): void {
  if (isRec(answer) && Number(answer.rst) === 1) return
  const msg = isRec(answer) ? (answer.msg ?? answer.message) : undefined
  throw new Error(typeof msg === 'string' && msg.trim() ? msg.trim() : fallback)
}

const same = (a: PhoneCamera, b: PhoneCamera): boolean => a.src === b.src && a.type === b.type

/** The robot's cameras, down camera first (VOS's page starts with the first ipu one). */
export async function listCameras(locationId: string, ip: string): Promise<PhoneCamera[]> {
  if (isIP(ip) === 0) throw new Error(`Not a robot IP address: ${ip}`)
  const answer = await vos.agentGet(locationId, ip, '/ui/camera')
  const body = isRec(answer) && isRec(answer.data) ? answer.data : answer
  if (!isRec(body)) throw new Error("The robot's answer has no camera list")
  const out: PhoneCamera[] = []
  for (const src of ['ipu', 'qrlocation'] as const) {
    const types = body[src]
    if (!Array.isArray(types)) continue
    for (const t of types) {
      const n = Number(t)
      if (Number.isInteger(n) && n >= 1 && n <= 3) out.push({ src, type: n })
    }
  }
  return out
}

const exitDecodeMode = (s: Stream): Promise<void> =>
  vos.agentGet(s.locationId, s.ip, '/qrlocation/exit_decode_mode').then(
    () => undefined,
    () => undefined
  )

/** Points the agent's picture at a camera, as VOS's page does when one is chosen. */
async function choose(s: Stream, c: PhoneCamera, prev?: PhoneCamera): Promise<void> {
  // as VOS's page does when it goes from a side camera to the IPU's
  if (prev?.src === 'qrlocation' && c.src === 'ipu') void exitDecodeMode(s)
  try {
    check(
      await vos.agentGet(s.locationId, s.ip, `/${c.src}/calib_set_camera/${c.type}`),
      "The robot didn't switch the camera"
    )
    if (same(s.camera, c)) s.note = undefined
  } catch (e) {
    if (same(s.camera, c)) s.note = errMsg(e)
  }
}

const subscription = (c: PhoneCamera): string =>
  JSON.stringify({
    cmd: 'sub',
    req: { src: c.src, data_hz: DATA_HZ, cam_type: c.type, img_quality: IMG_QUALITY }
  })

function wake(s: Stream): void {
  for (const w of [...s.waiting]) w()
}

/** The connection dropped: connect again, 1.5 s later and then longer, up to 7.5 s. */
function again(s: Stream, error: string): void {
  if (s.renew) clearInterval(s.renew)
  s.renew = null
  s.ws = null
  if (s.closed) return
  s.error = error
  // another certificate than the trusted one won't change by trying again
  if (/certificate/i.test(error)) {
    s.state = 'failed'
    wake(s)
    return
  }
  s.state = 'connecting'
  s.failures++
  s.retry = setTimeout(() => void connect(s), RETRY_MS * Math.min(s.failures, 5))
}

async function connect(s: Stream): Promise<void> {
  s.retry = null
  if (s.closed) return
  let ws: WebSocket
  try {
    ws = await openVosSocket(
      s.locationId,
      '/agent/ui/ws',
      {
        src: s.camera.src,
        data_hz: String(DATA_HZ),
        cam_type: String(s.camera.type),
        ip: s.ip,
        port: vos.AGENT_PORT,
        img_quality: String(IMG_QUALITY)
      },
      'camera connection'
    )
  } catch (e) {
    again(s, errMsg(e))
    return
  }
  if (s.closed) {
    ws.terminate()
    return
  }
  s.ws = ws
  s.state = 'open'
  s.error = undefined
  s.failures = 0
  ws.on('message', (data, isBinary) => {
    // text messages are the agent's own news: VOS's page doesn't show them either
    if (!isBinary || s.ws !== ws) return
    s.jpeg = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data)
    s.seq++
    s.at = Date.now()
    wake(s)
  })
  ws.on('close', (code) => {
    if (s.ws === ws) again(s, `VOS closed the camera connection (${code})`)
  })
  ws.on('error', (e) => {
    if (s.ws !== ws) return
    ws.terminate()
    again(s, e.message)
  })
  s.renew = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) ws.send(subscription(s.camera))
  }, RENEW_MS)
}

function close(s: Stream): void {
  if (s.closed) return
  s.closed = true
  streams.delete(s.id)
  if (s.retry) clearTimeout(s.retry)
  if (s.renew) clearInterval(s.renew)
  const ws = s.ws
  s.ws = null
  ws?.close()
  wake(s)
  // as VOS's page does when it stops showing a side camera
  if (s.camera.src === 'qrlocation') void exitDecodeMode(s)
}

function frameOf(s: Stream, after: number): PhoneCameraFrame {
  return {
    cid: s.id,
    state: s.state,
    error: s.error,
    note: s.note,
    seq: s.seq,
    at: s.at,
    jpeg: s.jpeg && s.seq > after ? s.jpeg.toString('base64') : undefined
  }
}

function get(owner: string, cid: string): Stream {
  const s = streams.get(cid)
  if (!s || s.owner !== owner)
    throw new Error('This camera stream ended. Turn the camera on again.')
  s.touchedAt = Date.now()
  return s
}

/** Starts a robot's camera picture for a phone; one per phone and robot, a new one replacing it. */
export function openCamera(
  owner: string,
  locationId: string,
  ip: string,
  camera: PhoneCamera
): PhoneCameraFrame {
  if (isIP(ip) === 0) throw new Error(`Not a robot IP address: ${ip}`)
  for (const old of [...streams.values()]) {
    if (old.owner === owner && old.locationId === locationId && old.ip === ip) close(old)
  }
  const s: Stream = {
    id: randomBytes(9).toString('base64url'),
    owner,
    locationId,
    ip,
    camera,
    ws: null,
    state: 'connecting',
    jpeg: null,
    seq: 0,
    at: 0,
    touchedAt: Date.now(),
    closed: false,
    failures: 0,
    retry: null,
    renew: null,
    waiting: new Set()
  }
  streams.set(s.id, s)
  sweeper ??= setInterval(sweep, 5e3)
  void choose(s, camera)
  void connect(s)
  return frameOf(s, 0)
}

/** The newest frame after `after`: as soon as there is one, or after WAIT_MS without. */
export async function cameraFrame(
  owner: string,
  cid: string,
  after: number
): Promise<PhoneCameraFrame> {
  const s = get(owner, cid)
  if (s.seq <= after && s.state !== 'failed' && !s.closed) {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        s.waiting.delete(done)
        resolve()
      }
      const timer = setTimeout(done, WAIT_MS)
      s.waiting.add(done)
    })
  }
  s.touchedAt = Date.now()
  return frameOf(s, after)
}

/** Shows another of the robot's cameras on the same stream. */
export function showCamera(owner: string, cid: string, camera: PhoneCamera): PhoneCameraFrame {
  const s = get(owner, cid)
  const prev = s.camera
  if (!same(prev, camera)) {
    s.camera = camera
    s.note = undefined
    if (s.ws?.readyState === WebSocket.OPEN) {
      s.ws.send(JSON.stringify({ cmd: 'unsub' }))
      s.ws.send(subscription(camera))
    }
    void choose(s, camera, prev)
  }
  return frameOf(s, s.seq)
}

export function closeCamera(owner: string, cid: string): void {
  const s = streams.get(cid)
  if (s && s.owner === owner) close(s)
}

/** Closes a phone's camera streams (it was forgotten), or every one (the phone link stopped). */
export function closeAllCameras(owner?: string): void {
  for (const s of [...streams.values()]) if (!owner || s.owner === owner) close(s)
}
