// The phone link: what FloorPilot (https://github.com/quick-tips/floor-pilot) and this app say to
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

import type {
  AgentKind,
  AnalysisFindings,
  AnalysisStatus,
  VosEventPage,
  VosEventQuery,
  VosFleetRobot,
  VosRobot
} from './types'
import type { DumpMedia } from './media'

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
  /** Why the robot refused the last remoteControl (its answer), until it takes one again. */
  driveError?: string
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

/**
 * Robot logs around a moment (an event of FloorPilot's Errors tab), downloaded on this computer
 * with every module, as Robot Logs → Download: saved into the Downloads folder, or with `analyze`
 * extracted into the library and analyzed.
 */
export interface PhoneLogsInput extends PhoneRobotRef {
  /** Robot code or IP, for the file and analysis names. */
  label: string
  /** The moment, epoch ms. */
  at: number
  /** Logs from this many minutes before to after it (1–15). */
  minutes: number
  /** What VOS recorded then (the event), told to the agent. */
  event?: string
  analyze?: {
    template: PhoneAnalyzeInput['template']
    /** The question; empty = the template's. */
    question: string
    faultCodes: string
    /** Empty = Settings' default agent. */
    agent?: AgentKind | ''
  }
}

/** `saved`: downloaded into the Downloads folder (a job without analysis). */
export type PhoneJobState =
  'preparing' | 'downloading' | 'extracting' | 'analyzing' | 'started' | 'saved' | 'error'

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
  /** The logs are analyzed once downloaded (left out by older versions, whose jobs all are). */
  analyze?: boolean
  /**
   * Started in this app's window (Robot Logs → Download), not from a phone: photos and videos can
   * be sent for its logs all the same. Left out by older versions, which follow only the phone's.
   */
  byComputer?: boolean
  /** Where the download was saved (state `saved`). */
  file?: string
  analysisId?: string
  /** The log dump the logs became, once they are in the library (with `analyze`). */
  dumpId?: string
  /**
   * Photos and videos sent for the logs (media.begin with jobId) while they are no dump, oldest
   * first: staged while they download, then they join the dump as soon as it is there, before the
   * analysis starts ([] after that), or are in `mediaFolder`. Left out by older versions, which
   * take none.
   */
  media?: PhoneMedia[]
  /**
   * Photos and videos can be sent for the logs now (media.begin with jobId): while they download,
   * and after into their dump, or for logs saved into Downloads their folder there. Left out by
   * older versions, which take them only for logs going into the library.
   */
  takesMedia?: boolean
  /**
   * The folder in Downloads the photos and videos sent for the logs were put in, when the logs are
   * no dump: saved into Downloads, or they didn't reach the library.
   */
  mediaFolder?: string
  error?: string
  createdAt: string
  updatedAt: string
}

/**
 * Work on this computer that brings logs into the library, from its jobs list (the Log dumps
 * page's): robot logs downloading from VOS, started here or from a phone (`vos`, which also
 * fetches a new dump's VOS errors), archives being extracted (`extract`) and folders being copied
 * in (`copy`).
 */
export interface PhoneLibraryJob {
  id: string
  kind: 'vos' | 'extract' | 'copy'
  /** As the jobs list shows it, e.g. "Robot logs · RC123 · 2026-12-09 14:00:00 ±15 min". */
  label: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  error?: string
  startedAt: string
  finishedAt?: string
  /** 0–1, while running, when it knows how far it is (a download whose size VOS gave). */
  progress?: number
  /** What it is doing now, while running ("12.3 MB of 40.1 MB", "Extracting into the log library…"). */
  detail?: string
  /**
   * Robot logs from VOS (`vos`), started here or from a phone, as `jobs` lists them: photos and
   * videos can be sent for them (media.begin with its id), while they download and after. Left out
   * by older versions, and for other jobs.
   */
  download?: PhoneJob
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

/** The agents that can run an analysis on this computer, for the phone's agent picker. */
export interface PhoneAgents {
  /** Settings' agent: what the phone's "Default" runs. */
  defaultAgent: AgentKind
  /** Those whose CLI is on this computer, in the pickers' order. */
  installed: AgentKind[]
}

/**
 * A location's VOS login, for the phone to sign in to VOS by itself (FloorPilot → Settings →
 * VOS sites on this phone). Only locations with a VOS server.
 */
export interface PhoneVosLogin {
  locationId: string
  name: string
  /** host:port */
  server: string
  protocol: 'https' | 'http'
  user: string
  /** '' when none is saved here. */
  password: string
  /** The certificate trusted in Locations, "sha256/<base64>"; '' = none. */
  fingerprint: string
  /** The version of the VOS app installed here, which this app signs in as; '' = not found. */
  clientVersion: string
}

/**
 * One of a robot's IPU cameras: src "ipu" (1 down, 2 up, 3 up with the rack lifted) or
 * "qrlocation" (1 left, 2 right, 3 long), as VOS's IPU page names them.
 */
export interface PhoneCamera {
  src: 'ipu' | 'qrlocation'
  type: number
}

/** A robot camera stream kept on the computer for the phone, and its newest frame. */
export interface PhoneCameraFrame {
  cid: string
  /** connecting (again, after `error`), open, or failed for good (VOS's certificate changed). */
  state: 'connecting' | 'open' | 'failed'
  error?: string
  /** Why the robot didn't switch to the camera chosen (it may show another). */
  note?: string
  /** The newest frame's number (0 = none yet), and when it came (epoch ms, the computer's clock). */
  seq: number
  at: number
  /** That frame, JPEG as base64, when it is newer than the phone's `after`. */
  jpeg?: string
}

/** A robot's path map and floor QR codes (/walle/path.json and optional /walle/map.json). */
export interface PhonePathMap {
  path: unknown
  map: unknown | null
}

/** A log dump in this computer's library, as FloorPilot lists it. */
export interface PhoneDump {
  id: string
  /** Folder name, e.g. 172.25.40.133_261122112400 */
  name: string
  locationId: string
  ip?: string
  robotCode?: string
  /** Its robot type's name (set by hand, else detected); '' when none matches. */
  robotTypeName: string
  /** When the robot collected the logs, on the robot's clock (ISO without zone). */
  collectedAt?: string
  addedAt: string
  notes: string
  /** Photos and videos attached. */
  media: number
  analyses: number
}

/** A photo or video attached to a dump (DumpMedia without where it is on this computer). */
export type PhoneMedia = Omit<DumpMedia, 'path'>

export interface PhoneDumpDetail {
  dump: PhoneDump
  /** Oldest first. */
  media: PhoneMedia[]
  /** Newest first. */
  analyses: PhoneAnalysisSummary[]
}

/** The methods the phone can call: name → [params, result]. */
export interface PhoneMethods {
  hello: [Record<string, never>, PhoneHello]
  /** Which agents are installed here, asked each time the phone shows its agent picker. */
  agents: [Record<string, never>, PhoneAgents]
  /** Every location's VOS login, password included, so the phone can reach VOS without this app. */
  'vos.logins': [Record<string, never>, PhoneVosLogin[]]
  robots: [{ locationId: string }, VosRobot[]]
  /** Every robot VOS knows (/faas/sys/allip), with bot kind and categories: the event trace filters. */
  'vos.fleet': [{ locationId: string }, VosFleetRobot[]]
  /** One page (50 events) of VOS's event trace, in VOS's order (oldest first); FloorPilot's Errors tab. */
  'vos.events': [VosEventQuery & { locationId: string }, VosEventPage]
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
  /** A robot's path map and floor QR codes, through VOS's proxy (/walle/path.json & map.json). */
  'robot.pathMap': [PhoneRobotRef, PhonePathMap]
  /** A robot's IPU cameras, as VOS's IPU page lists them (through VOS's proxy to its agent). */
  'camera.list': [PhoneRobotRef, PhoneCamera[]]
  /**
   * Starts a robot's camera picture on the computer (VOS's IPU WebSocket, 10 frames a second), one
   * per phone and robot; it closes 10 s after the phone stops asking for frames.
   */
  'camera.open': [PhoneRobotRef & { camera: PhoneCamera }, PhoneCameraFrame]
  /** The newest frame after `after`: as soon as there is one, or after about a second without. */
  'camera.frame': [{ cid: string; after: number }, PhoneCameraFrame]
  /** Shows another of the robot's cameras on the same stream. */
  'camera.show': [{ cid: string; camera: PhoneCamera }, PhoneCameraFrame]
  'camera.close': [{ cid: string }, null]
  analyze: [PhoneAnalyzeInput, PhoneJob]
  /** The robot's logs around a moment: saved, or downloaded & analyzed (see PhoneLogsInput). */
  'robot.logs': [PhoneLogsInput, PhoneJob]
  jobs: [Record<string, never>, PhoneJob[]]
  /**
   * What this computer is downloading or adding to its library, newest first: running jobs, and
   * those finished in the last hour (see PhoneLibraryJob).
   */
  'library.jobs': [Record<string, never>, PhoneLibraryJob[]]
  analyses: [{ locationId?: string; limit?: number }, PhoneAnalysisSummary[]]
  analysis: [{ id: string }, { summary: PhoneAnalysisSummary; report: string | null }]
  /**
   * The library's log dumps, newest collected first, or newest added to the library with sort
   * 'added'; every location's without locationId.
   */
  dumps: [{ locationId?: string; limit?: number; sort?: 'collected' | 'added' }, PhoneDump[]]
  /** A log dump with its photos and videos and its analyses. */
  dump: [{ id: string }, PhoneDumpDetail]
  /**
   * Small JPEGs (base64) of some of a dump's photos and videos (12 at most), or of those sent for a
   * download's logs that are no dump (jobId, PhoneJob.media); null where none.
   */
  'media.thumbs': [
    ({ dumpId: string } | { jobId: string }) & { names: string[] },
    Record<string, string | null>
  ]
  /** A photo, or a video's frame, as a JPEG at most 1600 px on its longer side (base64). */
  'media.view': [{ dumpId: string; name: string }, { jpeg: string }]
  /**
   * Starts adding a photo or video to a dump, or to a download's logs (jobId: a PhoneJob that
   * `takesMedia`, also while they are downloading): the dump they become, or for logs saved into
   * Downloads a folder beside them there (PhoneJob.mediaFolder). The file follows in media.chunk
   * calls of `chunk` bytes, in order, then media.finish. `takenAt` (epoch ms) dates it; else it is
   * dated when it arrives. An upload the phone stops sending for 30 minutes is dropped.
   */
  'media.begin': [
    ({ dumpId: string } | { jobId: string }) & { name: string; size: number; takenAt?: number },
    { uploadId: string; chunk: number }
  ]
  /** The upload's bytes from `offset` (base64). A piece sent again is written again, harmlessly. */
  'media.chunk': [{ uploadId: string; offset: number; data: string }, { received: number }]
  /**
   * Ends an upload once every byte came: it joins the dump's photos and videos (named as free), or
   * waits for the download's logs to be in the library or saved (PhoneJob.media).
   */
  'media.finish': [{ uploadId: string }, PhoneMedia]
  'media.cancel': [{ uploadId: string }, null]
  /** Moves one of a dump's photos or videos to this computer's Recycle Bin. */
  'media.remove': [{ dumpId: string; name: string }, null]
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
