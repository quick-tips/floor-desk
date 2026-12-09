// Robot sessions for the phone link: the phone's Standalone Tool talks to a robot the way VOS's own
// Standalone Tool 9.0 does, through this computer's VOS login.
//
// VOS's apps open a WebSocket to the VOS server per robot:
//   wss://<vos>/ws/interface?source=qs&no=<robot ip>&token=<login token>
// and send  {data: {url: "/ws/interface", method: "post",
//                   params: {command, request_params: {..., timestamp, language}, requestId, no}}}
// The server hands {command, request_params} to the robot's agent, which passes the robot's own
// requests to nav_client (vos_interface.py, ZeroMQ tcp://127.0.0.1:7776; robot logs: "Received qs
// data"). Answers come back as {data: {command, result: "success", data}}; the server also pushes
// {data: {command: "getRobotInfo", data: {nav_robot_info: {...}}}} with the robot's live state.
// Heartbeat: {type: "ping", ts} every 30 s, answered {type: "pong"}.
//
// Commands seen in robot logs: query_robot_basic_info, query_robot_capability (the robot's own
// list of actions and their parameters), request_control_permission, execute_nav_command
// ({command_name, command_type: "1", command_params}), register_or_unregister ({type:
// "register" | "unregister"}: online / offline with the RCS), request_operate_remote ({operate_type:
// "1" | "0"}: remote control on / off), and remoteControl, the joystick: {vel, vel_acc, omega,
// omega_acc, vel_heading, timeout: 200} about every 100 ms. The robot stops by itself when no
// remoteControl comes for `timeout` ms.
//
// VOS servers use a self-signed certificate. The window's requests go through a Chromium session
// that accepts exactly the fingerprint the user trusted (vos.ts); a WebSocket here goes through
// Node, which is told the same: the server's certificate is read once, checked against that
// fingerprint, and then trusted as the only CA for that server, with the fingerprint checked again
// on every connection.

import { createHash, randomBytes, X509Certificate } from "crypto";
import { Agent as HttpsAgent } from "https";
import { isIP } from "net";
import { connect as tlsConnect, type PeerCertificate } from "tls";
import WebSocket from "ws";
import type { PhoneRobotReply, PhoneRobotState } from "../../shared/phone";
import * as vos from "../vos";

/** A session nobody asked about for this long is closed (the phone polls about once a second). */
const IDLE_MS = 45e3
const REPLY_TIMEOUT_MS = 12e3
const CONNECT_TIMEOUT_MS = 12e3
const HEARTBEAT_MS = 30e3
/** The joystick: remoteControl is sent this often while held… */
const DRIVE_EVERY_MS = 100
/** …and held this long after the phone's last call: the phone calls every 100 ms while pressed. */
const DRIVE_HOLD_MS = 300
/** Robot-side deadman, as VOS's Standalone Tool sends it: the robot stops without a command. */
const DRIVE_TIMEOUT_MS = 200
/** Joystick limits: mm/s and mrad/s, as VOS's Standalone Tool's slow (250) and fast (1000) speeds. */
const MAX_VEL = 1000
const MAX_OMEGA = 500

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

interface Waiter {
  command: string
  requestId: number
  resolve: (r: PhoneRobotReply) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

interface Session {
  id: string
  owner: string
  locationId: string
  ip: string
  ws: WebSocket | null
  state: PhoneRobotState['state']
  error?: string
  info: Rec | null
  infoAt: number
  waiters: Waiter[]
  touchedAt: number
  remote: boolean
  drive: { params: Rec; until: number } | null
  driveTimer: NodeJS.Timeout | null
  /** The robot's reason for refusing the last remoteControl, until it takes one again. */
  driveError?: string
  /**
   * The robot's clock minus ours (ms), from the timestamp of its getRobotInfo pushes; 0 until the
   * first. Commands carry the robot's time: it ignores a move stamped more than 8 s off its own
   * clock (manual_ctrl_delay_threshold), without an error.
   */
  clockOffset: number
  heartbeat: NodeJS.Timeout | null
  opened: Promise<void>
}

const sessions = new Map<string, Session>()
let seq = 0
const nextRequestId = (): number => Date.now() * 1000 + (seq++ % 1000)

// ---------------------------------------------------------------- pinned TLS

const fingerprintOf = (raw: Buffer): string =>
  `sha256/${createHash('sha256').update(raw).digest('base64')}`

/** The server certificate (PEM) a location's VOS presented that matched its trusted fingerprint. */
const pinned = new Map<string, string>()

function readServerCert(host: string, port: number): Promise<PeerCertificate> {
  return new Promise((resolve, reject) => {
    const socket = tlsConnect(
      {
        host,
        port,
        servername: isIP(host) ? undefined : host,
        // only to read the certificate: nothing is sent over this connection
        rejectUnauthorized: false
      },
      () => {
        const cert = socket.getPeerCertificate()
        socket.end()
        if (!cert?.raw) reject(new Error('The VOS server sent no certificate'))
        else resolve(cert)
      }
    )
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
      socket.destroy()
      reject(new Error(`No answer from VOS at ${host}:${port}`))
    })
    socket.on('error', reject)
  })
}

async function pinnedCa(host: string, port: number, fingerprint: string): Promise<string> {
  const key = `${host}:${port}|${fingerprint}`
  const cached = pinned.get(key)
  if (cached) return cached
  const cert = await readServerCert(host, port)
  if (fingerprintOf(cert.raw) !== fingerprint) {
    throw new Error(
      "The VOS server's certificate is not the one trusted for this location. Run Test connection in Locations on the computer to review it."
    )
  }
  const pem = new X509Certificate(cert.raw).toString()
  pinned.set(key, pem)
  return pem
}

// ---------------------------------------------------------------- sessions

function stateOf(s: Session): PhoneRobotState {
  return {
    sid: s.id,
    state: s.state,
    error: s.error,
    info: s.info,
    infoAt: s.infoAt,
    remote: s.remote,
    driving: !!s.drive,
    driveError: s.driveError
  }
}

function get(owner: string, sid: string): Session {
  const s = sessions.get(sid)
  if (!s || s.owner !== owner) throw new Error('This robot session ended. Open the robot again.')
  s.touchedAt = Date.now()
  return s
}

function send(s: Session, command: string, params: Rec, requestId: number): void {
  if (s.ws?.readyState !== WebSocket.OPEN) throw new Error('Not connected to the robot through VOS')
  s.ws.send(
    JSON.stringify({
      data: {
        url: '/ws/interface',
        method: 'post',
        params: { command, request_params: params, requestId, no: s.ip }
      }
    })
  )
}

/** VOS's whole answer, shortened: something to go on when it gives no reason. */
function answerText(d: Rec): string {
  const t = JSON.stringify(d)
  return t.length > 400 ? `${t.slice(0, 400)}…` : t
}

/** The robot's clock against ours, as "+2.4 s". */
const offsetText = (ms: number): string =>
  `${ms < 0 ? '−' : '+'}${(Math.abs(ms) / 1000).toFixed(1)} s`

/** A failed answer's reason, wherever VOS or the robot put it; else VOS's whole answer. */
function failureText(d: Rec): string {
  const inner = isRec(d.data) ? d.data : {}
  for (const v of [d.msg, d.message, d.error_msg, inner.error_msg, inner.msg, inner.message]) {
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return `The robot answered ${String(d.result ?? 'without success')} · ${answerText(d)}`
}

function onMessage(s: Session, raw: WebSocket.RawData): void {
  let m: unknown
  try {
    m = JSON.parse(raw.toString())
  } catch {
    return
  }
  if (!isRec(m) || m.type === 'pong') return
  const d = isRec(m.data) ? m.data : null
  if (!d) return
  const command = typeof d.command === 'string' ? d.command : ''
  const ok = d.result === undefined || d.result === 'success'
  if (command === 'getRobotInfo') {
    if (ok && isRec(d.data)) {
      s.info = d.data
      s.infoAt = Date.now()
      const t = Number(d.data.timestamp)
      if (Number.isFinite(t) && t > 0) s.clockOffset = t - s.infoAt
    }
    return
  }
  if (command === 'remoteControl') {
    // nothing waits for the joystick's answers, so a refusal is the only sign the robot won't move
    s.driveError = ok
      ? undefined
      : `${failureText(d)} · robot clock ${offsetText(s.clockOffset)} from this computer`
    return
  }
  // the answer to the oldest request of that command (or the one whose id it carries)
  const rid = Number(d.requestId ?? (isRec(d.params) ? d.params.requestId : undefined))
  const i = s.waiters.findIndex(
    (w) => w.command === command && (!Number.isFinite(rid) || w.requestId === rid)
  )
  const w = i >= 0 ? s.waiters.splice(i, 1)[0] : undefined
  if (!w) return
  clearTimeout(w.timer)
  if (ok) w.resolve({ command, data: d.data ?? null, raw: m })
  else w.reject(new Error(failureText(d)))
}

function close(s: Session, error?: string): void {
  if (s.state === 'closed') return
  stopDriving(s)
  if (s.remote && s.ws?.readyState === WebSocket.OPEN) {
    // leave remote control as the Standalone Tool does when it lets go of a robot
    try {
      send(s, 'request_operate_remote', robotParams(s, { operate_type: '0' }), nextRequestId())
    } catch {
      // closing anyway
    }
  }
  s.state = 'closed'
  s.error = error ?? s.error
  s.remote = false
  if (s.heartbeat) clearInterval(s.heartbeat)
  for (const w of s.waiters.splice(0)) {
    clearTimeout(w.timer)
    w.reject(new Error(s.error ?? 'The robot session closed'))
  }
  const ws = s.ws
  s.ws = null
  // give the last message a moment to leave
  if (ws) setTimeout(() => ws.terminate(), 300).unref()
}

/** A command's request_params, stamped with the robot's time (see clockOffset). */
function robotParams(s: Session, params: Rec, language = 'en-us'): Rec {
  return { ...params, timestamp: Date.now() + s.clockOffset, language }
}

/**
 * Opens a WebSocket to a location's VOS (`path` with `query` and a login token), trusting exactly
 * the certificate trusted for it in Locations; signs in again once when VOS refuses the token.
 * `what` names the connection in errors.
 */
export async function openVosSocket(
  locationId: string,
  path: string,
  query: Record<string, string>,
  what = 'robot connection'
): Promise<WebSocket> {
  let target = await vos.socketTarget(locationId, path, query)
  for (let attempt = 0; ; attempt++) {
    const fingerprint = target.fingerprint
    const agent = target.secure
      ? new HttpsAgent({
          ca: await pinnedCa(target.host, target.port, fingerprint),
          // the server's own certificate is the CA, and it is taken for exactly that certificate:
          // it need not name the address dialled
          allowPartialTrustChain: true,
          checkServerIdentity: (_host: string, cert: PeerCertificate): Error | undefined =>
            fingerprintOf(cert.raw) === fingerprint
              ? undefined
              : new Error('VOS presented another certificate than the trusted one')
        })
      : undefined
    const ws = new WebSocket(target.url, { handshakeTimeout: CONNECT_TIMEOUT_MS, agent })
    // an 'error' nobody listens to would take the app down; callers report errors themselves
    ws.on('error', () => undefined)
    const result = await new Promise<'open' | 'unauthorized' | Error>((resolve) => {
      ws.once('open', () => resolve('open'))
      ws.once('unexpected-response', (_req, res) =>
        resolve(
          res.statusCode === 401 || res.statusCode === 403
            ? 'unauthorized'
            : new Error(`VOS refused the ${what} (HTTP ${res.statusCode})`)
        )
      )
      ws.once('error', (e) => resolve(e))
    })
    if (result === 'open') return ws
    ws.terminate()
    if (result === 'unauthorized' && attempt === 0) {
      target = await vos.socketTarget(locationId, path, query, true)
      continue
    }
    throw result === 'unauthorized' ? new Error(`VOS refused the login for the ${what}`) : result
  }
}

async function connect(s: Session): Promise<void> {
  s.ws = await openVosSocket(s.locationId, '/ws/interface', { source: 'qs', no: s.ip })
}

/** Opens (or reuses) this phone's session with a robot. */
export async function openSession(
  owner: string,
  locationId: string,
  ip: string
): Promise<PhoneRobotState> {
  if (isIP(ip) === 0) throw new Error(`Not a robot IP address: ${ip}`)
  for (const s of sessions.values()) {
    if (s.owner === owner && s.locationId === locationId && s.ip === ip && s.state !== 'closed') {
      s.touchedAt = Date.now()
      return stateOf(s)
    }
  }
  const s: Session = {
    id: randomBytes(9).toString('base64url'),
    owner,
    locationId,
    ip,
    ws: null,
    state: 'connecting',
    info: null,
    infoAt: 0,
    waiters: [],
    touchedAt: Date.now(),
    remote: false,
    drive: null,
    driveTimer: null,
    clockOffset: 0,
    heartbeat: null,
    opened: Promise.resolve()
  }
  sessions.set(s.id, s)
  s.opened = connect(s).then(
    () => {
      if (s.state === 'closed') {
        s.ws?.terminate()
        return
      }
      const ws = s.ws!
      s.state = 'open'
      ws.on('message', (raw) => onMessage(s, raw))
      ws.on('close', (code) => close(s, `VOS closed the robot connection (${code})`))
      ws.on('error', (e) => close(s, e.message))
      s.heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }))
      }, HEARTBEAT_MS)
    },
    (e: unknown) => close(s, e instanceof Error ? e.message : String(e))
  )
  return stateOf(s)
}

export function sessionState(owner: string, sid: string): PhoneRobotState {
  return stateOf(get(owner, sid))
}

/** One request to the robot; resolves with its answer. */
export async function call(
  owner: string,
  sid: string,
  command: string,
  params: Rec = {},
  language?: string
): Promise<PhoneRobotReply> {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(command)) throw new Error(`Not a robot command: ${command}`)
  if (command === 'remoteControl') throw new Error('Drive the robot with robot.drive')
  const s = get(owner, sid)
  await s.opened
  const requestId = nextRequestId()
  const reply = await new Promise<PhoneRobotReply>((resolve, reject) => {
    const timer = setTimeout(() => {
      const i = s.waiters.findIndex((w) => w.requestId === requestId)
      if (i >= 0) s.waiters.splice(i, 1)
      reject(new Error(`No answer from the robot to ${command} in ${REPLY_TIMEOUT_MS / 1000} s`))
    }, REPLY_TIMEOUT_MS)
    s.waiters.push({ command, requestId, resolve, reject, timer })
    try {
      send(s, command, robotParams(s, params, language), requestId)
    } catch (e) {
      clearTimeout(timer)
      s.waiters.pop()
      reject(e)
    }
  })
  if (command === 'request_operate_remote') {
    s.remote = String(params.operate_type) === '1'
    s.driveError = undefined
    if (!s.remote) stopDriving(s)
  }
  if (command === 'register_or_unregister' && params.type === 'register') {
    // online: the RCS has the robot, and remote control is over
    s.remote = false
    stopDriving(s)
  }
  return reply
}

// ---------------------------------------------------------------- joystick

function sendDrive(s: Session, params: Rec): void {
  try {
    send(s, 'remoteControl', robotParams(s, params), nextRequestId())
  } catch {
    stopDriving(s)
  }
}

function stopParams(): Rec {
  return {
    vel: 0,
    vel_acc: 250,
    timeout: DRIVE_TIMEOUT_MS,
    omega: 0,
    omega_acc: 250,
    vel_heading: 0
  }
}

function stopDriving(s: Session): void {
  const was = !!s.drive
  s.drive = null
  if (s.driveTimer) clearInterval(s.driveTimer)
  s.driveTimer = null
  if (was && s.ws?.readyState === WebSocket.OPEN) {
    try {
      send(s, 'remoteControl', robotParams(s, stopParams()), nextRequestId())
    } catch {
      // the robot stops on its own DRIVE_TIMEOUT_MS later
    }
  }
}

/** Hold the joystick for DRIVE_HOLD_MS: vel in mm/s (+ forward), omega in mrad/s (+ left). */
export function drive(
  owner: string,
  sid: string,
  vel: number,
  omega: number,
  fast: boolean
): PhoneRobotState {
  const s = get(owner, sid)
  if (s.state !== 'open') throw new Error('Not connected to the robot')
  if (!s.remote) throw new Error('Turn on remote control first')
  if (!Number.isFinite(vel) || !Number.isFinite(omega)) throw new Error('Bad joystick values')
  const v = Math.max(-MAX_VEL, Math.min(MAX_VEL, Math.round(vel)))
  const w = Math.max(-MAX_OMEGA, Math.min(MAX_OMEGA, Math.round(omega)))
  if (v === 0 && w === 0) {
    stopDriving(s)
    return stateOf(s)
  }
  const params: Rec = {
    vel: v,
    vel_acc: v === 0 ? 250 : fast ? 1000 : 250,
    timeout: DRIVE_TIMEOUT_MS,
    omega: w,
    omega_acc: w === 0 ? 0 : 250,
    vel_heading: 0
  }
  const first = !s.drive
  s.drive = { params, until: Date.now() + DRIVE_HOLD_MS }
  if (first) {
    sendDrive(s, params)
    s.driveTimer = setInterval(() => {
      if (!s.drive) return
      if (Date.now() > s.drive.until) stopDriving(s)
      else sendDrive(s, s.drive.params)
    }, DRIVE_EVERY_MS)
  }
  return stateOf(s)
}

export function stop(owner: string, sid: string): PhoneRobotState {
  const s = get(owner, sid)
  stopDriving(s)
  return stateOf(s)
}

export function closeSession(owner: string, sid: string): void {
  const s = sessions.get(sid)
  if (!s || s.owner !== owner) return
  close(s, 'Closed')
  sessions.delete(sid)
}

/** Closes every session of a device (it was removed) or all of them (the link was turned off). */
export function closeAll(owner?: string): void {
  for (const s of [...sessions.values()]) {
    if (owner && s.owner !== owner) continue
    close(s, 'The phone link was turned off')
    sessions.delete(s.id)
  }
}

setInterval(() => {
  const now = Date.now()
  for (const s of [...sessions.values()]) {
    if (now - s.touchedAt > IDLE_MS) {
      close(s, 'Closed after the phone stopped asking')
      sessions.delete(s.id)
    }
  }
}, 10e3).unref()
