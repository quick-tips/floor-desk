// The phone link: what FloorPilot (https://github.com/yudonglin/floor-pilot) and this app say to
// each other. Keep `floor-pilot/src/link/protocol.ts` in sync when PHONE_PROTOCOL or RPC shapes
// change.
//
// Transport (src/main/phone/server.ts ↔ floor-pilot/src/link/client.ts): the phone POSTs JSON to
// http://<computer>:<port>/rpc
//   { v: 1, d: <device id>, n: <nonce, base64>, c: <ciphertext + tag, base64> }
// sealed with AES-256-GCM (random 12-byte nonce, 16-byte tag) under the 32-byte key the phone took
// from the pairing QR code, with the additional data "rla-phone/1/<device id>/req".
// The plaintext is a PhoneRequest. The answer is { n, c } sealed the same way with ".../res", the
// plaintext a PhoneResponse. A request older or newer than 5 minutes, or with an id already
// seen, is refused, so a recorded request cannot be played again.

import type { AgentKind, AnalysisFindings, AnalysisStatus, VosRobot } from './types'

export const PHONE_PROTOCOL = 1

/** What the pairing QR code holds: rlaphone://pair?v=1&d=<id>&k=<key>&p=<port>&h=<a,b>&n=<name> */
export interface PhonePairing {
  deviceId: string
  /** 32-byte key, base64url. */
  key: string
  port: number
  /** This computer's addresses, the likeliest first (LAN, then Tailscale). */
  hosts: string[]
  /** This computer's name. */
  pcName: string
}

export interface PhoneRequest {
  /** Random, never reused: the answer carries it back, and a repeat is refused. */
  id: string
  /** Epoch ms on the phone's clock. */
  t: number
  /** The phone's name, shown in Settings → Phone link. */
  name?: string
  m: keyof PhoneMethods
  p: unknown
}

export type PhoneResponse =
  { id: string; ok: true; r: unknown } | { id: string; ok: false; e: string }

/** One robot the phone works with, through this computer's VOS login. */
export interface PhoneRobotRef {
  locationId: string
  ip: string
}

/** A VOS robot session's state, polled by the phone about once a second. */
export interface PhoneRobotState {
  sid: string
  /** connecting → open; closed when VOS hung up or the session timed out (open it again). */
  state: 'connecting' | 'open' | 'closed'
  error?: string
  /**
   * The latest getRobotInfo push from VOS (its `data`): nav_robot_info with location, battery,
   * robot_state, error codes… Its shape is VOS's and the robot's, so the phone reads it loosely.
   */
  info: Record<string, unknown> | null
  /** Epoch ms of `info`. */
  infoAt: number
  /** Remote control (request_operate_remote 1) is on for this session. */
  remote: boolean
  /** The joystick is moving the robot. */
  driving: boolean
}

/** A robot's answer to a command sent through VOS (its `data`), with VOS's whole message. */
export interface PhoneRobotReply {
  command: string
  data: unknown
  raw: unknown
}

/** Download & analyze, started from the phone. */
export interface PhoneAnalyzeInput extends PhoneRobotRef {
  /** Robot code or IP, for the file and analysis names. */
  label: string
  /** The incident was this many minutes ago (0 = now), on this computer's clock. */
  agoMinutes: number
  /** Logs from this many minutes before to after the incident (1–15). */
  minutes: number
  template: 'root' | 'fault' | 'health' | 'custom'
  /** The question; empty = the template's. */
  question: string
  faultCodes: string
  /** Empty = Settings' default agent. */
  agent?: AgentKind | ''
}

export type PhoneJobState =
  'preparing' | 'downloading' | 'extracting' | 'analyzing' | 'started' | 'error'

export interface PhoneJob {
  id: string
  locationId: string
  ip: string
  label: string
  /** The incident time, "YYYY-MM-DD HH:mm:ss" on this computer's clock. */
  at: string
  minutes: number
  state: PhoneJobState
  /** Bytes downloaded so far / in all (0 when VOS doesn't say). */
  got: number
  total: number
  analysisId?: string
  error?: string
  createdAt: string
  updatedAt: string
}

export interface PhoneAnalysisSummary {
  id: string
  title: string
  status: AnalysisStatus
  locationId?: string
  dumpName: string
  robotTypeName: string
  createdAt: string
  updatedAt: string
  hasReport: boolean
  error?: string
  findings?: AnalysisFindings
}

export interface PhoneHello {
  pcName: string
  appVersion: string
  locations: { id: string; name: string; vos: boolean }[]
  /** The location the computer shows ('' with All locations). */
  activeLocationId: string
  defaultAgent: AgentKind
}

/** The methods the phone can call: name → [params, result]. */
export interface PhoneMethods {
  hello: [Record<string, never>, PhoneHello]
  robots: [{ locationId: string }, VosRobot[]]
  'robot.open': [PhoneRobotRef, PhoneRobotState]
  'robot.state': [{ sid: string }, PhoneRobotState]
  /**
   * One request to the robot (VOS's /ws/interface), e.g. query_robot_capability,
   * request_control_permission, execute_nav_command, register_or_unregister,
   * request_operate_remote. `params` become its request_params (timestamp and language added).
   */
  'robot.call': [
    { sid: string; command: string; params?: Record<string, unknown>; language?: string },
    PhoneRobotReply
  ]
  /**
   * Hold the joystick: the computer sends remoteControl every 100 ms while the phone keeps calling
   * (each call holds for 300 ms), then stops the robot. vel in mm/s, omega in mrad/s.
   */
  'robot.drive': [{ sid: string; vel: number; omega: number; fast?: boolean }, PhoneRobotState]
  'robot.stop': [{ sid: string }, PhoneRobotState]
  'robot.close': [{ sid: string }, null]
  analyze: [PhoneAnalyzeInput, PhoneJob]
  jobs: [Record<string, never>, PhoneJob[]]
  analyses: [{ locationId?: string; limit?: number }, PhoneAnalysisSummary[]]
  analysis: [{ id: string }, { summary: PhoneAnalysisSummary; report: string | null }]
}

export type PhoneMethod = keyof PhoneMethods
export type PhoneParams<M extends PhoneMethod> = PhoneMethods[M][0]
export type PhoneResult<M extends PhoneMethod> = PhoneMethods[M][1]

/** A paired phone, as Settings → Phone link lists it. */
export interface PhoneDevice {
  id: string
  name: string
  createdAt: string
  /** Missing while the pairing code is shown and the phone has not used it yet. */
  pairedAt?: string
  lastSeenAt?: string
  lastAddress?: string
}

export interface PhoneLinkStatus {
  enabled: boolean
  port: number
  listening: boolean
  error?: string
  pcName: string
  /** Addresses the phone can try, with the network each is on. */
  addresses: { address: string; network: string; tailscale: boolean }[]
  devices: PhoneDevice[]
}
