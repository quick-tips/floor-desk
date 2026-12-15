// Tickets to the support team, submitted from an analysis. They go where the VOS app's Ticket
// Submission sends its own: the VOS cloud server, which that app lists each project's tickets from.
// A ticket submitted here is therefore in VOS → Ticket Submission, for anyone signed in to the site.
//
// Endpoints (taken from VOS's "ticketing" web app 1.4.0), on the VOS app's cloud server:
//   POST /api/external/ticket/attachments/presign-put  {fileName, fileSize, contentType, expireSeconds}
//   PUT  <the presigned address it answers with>       the file's bytes
//   POST /api/external/ticket/cases                    the ticket   -> {ticketId, caseNo, customerStatus…}
//   POST /api/external/ticket/cases/detail             {ticketId}   -> {ticket: {…}}
// Bodies are sent as {encryptedData, iv}: the JSON under AES-256-CBC, with the key every VOS app
// carries. It is read from the VOS app installed on this computer, never kept here. Answers are
// plain JSON: {code: 200, message, data}. There is no sign-in.

import { app, clipboard, net, session, shell } from 'electron'
import { createCipheriv, randomBytes } from 'crypto'
import { openAsBlob, promises as fsp } from 'fs'
import { basename, extname, join } from 'path'
import {
  type AnalysisMeta,
  type AnalysisTicket,
  type Dump,
  type Location,
  TICKET_PRIORITIES,
  type TicketInput,
  type TicketProgress,
  type TicketSetup
} from '../shared/types'
import { t } from '../shared/i18n'
import { collectedEpoch, robotClock, wallHere, wallToMs } from '../shared/vos'
import * as agent from './agent'
import { archiveName, exportDump } from './dumpExport'
import { cancelJob, getDump, getJobs } from './library'
import { listMedia } from './media'
import { getSettings } from './settings'
import { broadcast, errMsg, isRec, nowIso, type Rec } from './util'
import { vosCloudServer, vosResourceDirs } from './vos'

const API = '/api/external/ticket'
const TIMEOUT_MS = 15000
/** How long a presigned upload address stays valid, as VOS asks for. */
const PRESIGN_SECONDS = 600
/** Waits between tries of a step that can be repeated safely (as VOS does). */
const RETRY_MS = [1000, 3000]
/** An upload slower than this gives up. */
const MIN_UPLOAD_BYTES_PER_S = 64 * 1024

const CONTENT_TYPES: Record<string, string> = {
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.7z': 'application/x-7z-compressed',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm'
}

// ---------------------------------------------------------------- the ticket server

interface Server {
  url: string
  key: Buffer
}

/** The key the installed VOS app encrypts ticket requests with, or null without one that has it. */
async function ticketKey(): Promise<Buffer | null> {
  const sdk = join('node_modules', '@quicktron', 'vos-api-sdk', 'dist', 'main.cjs')
  for (const dir of vosResourceDirs()) {
    const code = await fsp.readFile(join(dir, sdk), 'utf8').catch(() => '')
    const key = /TICKET_AES_KEY\s*=\s*[\w.]+\(\s*"([A-Za-z0-9+/]{43}=)"/.exec(code)?.[1]
    if (key) return Buffer.from(key, 'base64')
  }
  return null
}

async function ticketServer(): Promise<Server> {
  const key = await ticketKey()
  if (!key) {
    throw new Error(
      t(
        'Tickets go through the VOS app on this computer, and none that can submit them was found. Install or upgrade the VOS app (1.4.0 or newer).'
      )
    )
  }
  const url = await vosCloudServer()
  if (!url) {
    throw new Error(
      t(
        'The VOS app on this computer has no cloud server set, which is where tickets go. Sign in to the VOS app, then try again.'
      )
    )
  }
  return { url, key }
}

/** The request got no usable answer: whether the server acted on it is unknown. */
class NoAnswerError extends Error {}

/**
 * `fetch` on a connection of its own. Chromium sends a request again by itself when a connection it
 * had used before closes without an answer, a POST too, so a ticket could be created twice; on a new
 * connection it doesn't.
 */
async function fetchOnce(url: string, init: RequestInit): Promise<Response> {
  const own = session.fromPartition('ticket-create')
  await own.closeAllConnections()
  return own.fetch(url, init)
}

/**
 * POSTs an encrypted body; resolves with the answer's data, throws the server's own message.
 * `once`: for a request that must not reach the server twice.
 */
async function call(
  s: Server,
  path: string,
  body: Rec,
  { signal, once }: { signal?: AbortSignal; once?: boolean } = {}
): Promise<Rec> {
  const iv = randomBytes(16)
  const cipher = createCipheriv('aes-256-cbc', s.key, iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()])
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  let answer: unknown
  let status = 0
  try {
    const res = await (once ? fetchOnce : net.fetch)(`${s.url}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        encryptedData: encrypted.toString('base64'),
        iv: iv.toString('base64')
      }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    status = res.status
    answer = JSON.parse(await res.text())
  } catch (e) {
    signal?.throwIfAborted()
    const why = timeout.aborted
      ? t('no answer in {n} s', { n: TIMEOUT_MS / 1000 })
      : status
        ? `HTTP ${status}`
        : errMsg(e)
    throw new NoAnswerError(t("Can't reach the ticket server: {why}", { why }), { cause: e })
  }
  if (!isRec(answer) || Number(answer.code) !== 200) {
    const message = isRec(answer) ? String(answer.message ?? answer.msg ?? '') : ''
    throw new Error(message || `HTTP ${status}`)
  }
  const data = isRec(answer.data) ? answer.data : {}
  // some answers wrap their data once more
  return isRec(data.data) ? data.data : data
}

/** Runs a step that can be repeated safely up to three times. */
async function retrying<T>(signal: AbortSignal, step: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await step()
    } catch (e) {
      signal.throwIfAborted()
      if (i >= RETRY_MS.length) throw e
      await new Promise((r) => setTimeout(r, RETRY_MS[i]))
      signal.throwIfAborted()
    }
  }
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Uploads one file; resolves with what the ticket names it by. */
async function upload(s: Server, path: string, name: string, signal: AbortSignal): Promise<Rec> {
  const { size } = await fsp.stat(path)
  const contentType = CONTENT_TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream'
  return retrying(signal, async () => {
    const p = await call(
      s,
      `${API}/attachments/presign-put`,
      { fileName: name, fileSize: size, contentType, expireSeconds: PRESIGN_SECONDS },
      { signal }
    )
    const url = text(p.url) || text(p.putUrl) || text(p.uploadUrl)
    if (!url) throw new Error(t('The ticket server gave no address to upload to'))
    const headers: Record<string, string> = { 'Content-Type': contentType }
    if (isRec(p.headers)) for (const [k, v] of Object.entries(p.headers)) headers[k] = String(v)
    const limit = Math.max(120e3, (size / MIN_UPLOAD_BYTES_PER_S) * 1000)
    // Node's fetch, not net.fetch: it streams the file from disk with its length known, where
    // net.fetch gathers the whole body in memory first (a dump's logs can be hundreds of MB)
    const res = await fetch(url, {
      method: text(p.method) || 'PUT',
      headers,
      body: await openAsBlob(path, { type: contentType }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(limit)])
    })
    await res.arrayBuffer().catch(() => undefined)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return {
      uploadId: p.uploadId,
      fileName: p.fileName || name,
      fileSize: p.fileSize || size,
      contentType: p.contentType || contentType,
      r2Bucket: p.r2Bucket,
      r2ObjectKey: p.r2ObjectKey,
      r2Etag: res.headers.get('etag') || p.r2Etag
    }
  })
}

// ---------------------------------------------------------------- the form

const CONFIDENCE = {
  high: () => t('high confidence'),
  medium: () => t('medium confidence'),
  low: () => t('low confidence')
}

/** What the ticket says before the user edits it: the recorded findings, and which robot. */
function draftDescription(meta: AnalysisMeta, dump: Dump | undefined): string {
  const f = meta.findings
  const robot = [meta.robotTypeName, dump?.ip].filter(Boolean).join(' · ')
  const where = [
    f?.qr && t('QR {qr}', { qr: f.qr }),
    f?.position && `x ${f.position.x}, y ${f.position.y} mm`
  ].filter(Boolean)
  const lines: (string | null)[] = [
    f?.cause ?? meta.title,
    '',
    `${t('Robot')}: ${robot}`,
    f?.codes.length ? `${t('Fault codes')}: ${f.codes.join(', ')}` : null,
    f?.at ? `${t('Time')}: ${t('{at} robot clock', { at: f.at })}` : null,
    where.length ? `${t('Position')}: ${where.join(' · ')}` : null,
    `${t('Log dump')}: ${meta.dumpName}`,
    ...(f?.checks.length
      ? ['', `${t('To check on site')}:`, ...f.checks.map((c) => `- ${c}`)]
      : []),
    '',
    f
      ? t('From a log analysis by an AI agent in FloorDesk ({confidence}).', {
          confidence: CONFIDENCE[f.confidence]?.() ?? f.confidence
        })
      : t('From a log analysis by an AI agent in FloorDesk.')
  ]
  return lines.filter((l) => l !== null).join('\n')
}

/** When the fault happened, on this computer's clock: as found, else when the logs were collected. */
function faultTime(meta: AnalysisMeta, dump: Dump | undefined): string {
  const at = meta.findings?.at
  const found = at ? robotClock(dump ?? {}).toEpoch(at) : null
  const epoch = found ?? (dump ? collectedEpoch(dump) : null)
  return epoch === null ? '' : wallHere(epoch)
}

async function subject(
  id: string
): Promise<{ meta: AnalysisMeta; dump?: Dump; location?: Location }> {
  await agent.listAnalyses() // loads them, if nothing has yet
  const meta = agent.getMeta(id)
  if (!meta) throw new Error(t('Analysis not found'))
  const dump = await getDump(meta.dumpId)
  // the location itself, never another standing in for it: the ticket goes to its project
  const { locations } = await getSettings()
  const locationId = meta.locationId ?? dump?.locationId
  const location =
    locations.find((l) => l.id === locationId) ??
    (!locationId && locations.length === 1 ? locations[0] : undefined)
  return { meta, dump, location }
}

const noProject = (location?: Location): string =>
  location
    ? t(
        "{name} has no VOS project code yet, which says whose ticket it is. Open it in Locations while you can reach the site's VOS server, then try again.",
        { name: location.name }
      )
    : t(
        "This analysis' location is no longer set up, so there is no project to submit a ticket to."
      )

/** What the Submit ticket dialog starts with, or why a ticket can't be submitted (`problem`). */
export async function ticketSetup(id: string): Promise<TicketSetup> {
  const { meta, dump, location } = await subject(id)
  let problem = location?.vosProjectCode ? '' : noProject(location)
  if (!problem) {
    try {
      await ticketServer()
    } catch (e) {
      problem = errMsg(e)
    }
  }
  const user = location?.vosUser.trim() ?? ''
  return {
    ...(problem ? { problem } : {}),
    projectCode: location?.vosProjectCode ?? '',
    projectName: location?.name ?? '',
    title: meta.title,
    description: draftDescription(meta, dump),
    occurredAt: faultTime(meta, dump),
    contactName: user.split('@')[0],
    contactEmail: user.includes('@') ? user : '',
    hasReport: meta.hasReport,
    logsName: dump ? archiveName(dump, 'tar.gz') : null,
    media: dump ? await listMedia(dump.id).catch(() => []) : []
  }
}

// ---------------------------------------------------------------- submitting

/** The submissions under way, by analysis; aborting one stops it while it is still uploading. */
const submitting = new Map<string, AbortController>()

export function cancelTicket(id: string): void {
  submitting.get(id)?.abort()
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function checkInput(input: TicketInput): void {
  const need = (ok: unknown, message: string): void => {
    if (!ok) throw new Error(message)
  }
  need(input.title.trim(), t('Enter a title'))
  need(TICKET_PRIORITIES.includes(input.priority), t('Choose the urgency'))
  need(wallToMs(input.occurredAt) !== null, t('Enter the fault time'))
  need(input.contactName.trim(), t('Enter a contact name'))
  for (const email of [input.contactEmail.trim(), input.assigneeEmail.trim()])
    need(!email || EMAIL_RE.test(email), t('{email} is not an email address', { email }))
  need(input.description.trim(), t('Enter a description'))
  need(input.report || input.logs || input.files.length, t('VOS takes no ticket without a file'))
}

/** Packs the dump as a .tar.gz into `dir` (a job in the jobs list, like an export). */
async function packLogs(dump: Dump, dir: string, signal: AbortSignal): Promise<string> {
  const dest = join(dir, archiveName(dump, 'tar.gz'))
  const before = new Set(getJobs().map((j) => j.id))
  const packing = exportDump(dump, dest, 'tar.gz')
  // runJob lists its job before it first waits for anything
  const mine = getJobs().find((j) => !before.has(j.id))
  const stop = (): void => {
    if (mine) cancelJob(mine.id)
  }
  signal.addEventListener('abort', stop, { once: true })
  const job = await packing.finally(() => signal.removeEventListener('abort', stop))
  signal.throwIfAborted()
  if (job.status !== 'done')
    throw new Error(t("Couldn't pack the logs: {why}", { why: job.error ?? job.status }))
  // deleted once it is sent: nothing to show in its folder
  delete job.outputPath
  return dest
}

/**
 * Submits a ticket for an analysis: uploads its files, then creates it. Nothing is created unless
 * every file is up. The ticket is kept on the analysis.
 */
export async function submitTicket(id: string, input: TicketInput): Promise<AnalysisTicket> {
  checkInput(input)
  const { meta, dump, location } = await subject(id)
  if (!location?.vosProjectCode) throw new Error(noProject(location))
  if (submitting.has(id))
    throw new Error(t('A ticket for this analysis is already being submitted'))
  const abort = new AbortController()
  submitting.set(id, abort)
  const tell = (p: TicketProgress): void => broadcast('ticket:progress', id, p)
  let temp = ''
  try {
    const server = await ticketServer()
    const files = input.files.map((path) => ({ path, name: basename(path) }))
    if (input.report) {
      files.unshift({ path: join(meta.workspace, 'report.md'), name: `${meta.dumpName} report.md` })
    }
    if (input.logs) {
      if (!dump) throw new Error(t('Log dump not found - rescan the library'))
      tell({ step: 'packing' })
      temp = await fsp.mkdtemp(join(app.getPath('temp'), 'floordesk-ticket-'))
      const path = await packLogs(dump, temp, abort.signal)
      files.push({ path, name: basename(path) })
    }
    const attachments: Rec[] = []
    for (const [i, f] of files.entries()) {
      tell({ step: 'uploading', n: i + 1, total: files.length, name: f.name })
      try {
        attachments.push(await upload(server, f.path, f.name, abort.signal))
      } catch (e) {
        abort.signal.throwIfAborted()
        throw new Error(
          t("Couldn't upload {name}: {why}. No ticket was created.", {
            name: f.name,
            why: errMsg(e)
          }),
          { cause: e }
        )
      }
    }
    abort.signal.throwIfAborted()
    // from here on it can't be taken back
    submitting.set(id, new AbortController())
    tell({ step: 'submitting' })
    const ticket = await create(server, location, input, attachments)
    await agent.setTickets(id, [...(agent.getMeta(id)?.tickets ?? []), ticket])
    return ticket
  } catch (e) {
    if (abort.signal.aborted) {
      throw new Error(t('Cancelled. No ticket was created.'), { cause: e })
    }
    throw e
  } finally {
    submitting.delete(id)
    if (temp) {
      await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined)
    }
  }
}

/** Creates the ticket, with the fields VOS's own form sends. Never repeated: it could make two. */
async function create(
  server: Server,
  location: Location,
  input: TicketInput,
  attachments: Rec[]
): Promise<AnalysisTicket> {
  const title = input.title.trim()
  const description = input.description.trim()
  const contactName = input.contactName.trim()
  const contactEmail = input.contactEmail.trim()
  const user = location.vosUser.trim()
  const unsure = t(
    "The ticket server didn't confirm the ticket, but it may have been created. Look in VOS's Ticket Submission before you submit it again."
  )
  let data: Rec
  try {
    data = await call(
      server,
      `${API}/cases`,
      {
        projectCode: location.vosProjectCode,
        submitterEmail: user || contactEmail || 'admin',
        submitterName: user.split('@')[0] || contactName,
        contactEmail,
        contactName,
        contactPhone: input.contactPhone.trim(),
        title,
        description,
        feedbackContent: description,
        priority: input.priority,
        problemOccurredAt: input.occurredAt.slice(0, 19).replace(' ', 'T'),
        category: 'VEHICLE_SOFTWARE',
        serviceLevel: 'NOT_AFTER_SALES',
        afterSales: false,
        visibleToCustomer: true,
        rdAssigneeEmail: input.assigneeEmail.trim() || undefined,
        attachments
      },
      { once: true }
    )
  } catch (e) {
    if (e instanceof NoAnswerError) throw new Error(`${unsure} (${e.message})`, { cause: e })
    throw new Error(t('The ticket server refused the ticket: {why}', { why: errMsg(e) }), {
      cause: e
    })
  }
  const ticketId = Number(data.ticketId)
  if (!Number.isSafeInteger(ticketId) || ticketId <= 0) throw new Error(unsure)
  return {
    ticketId,
    caseNo: text(data.caseNo) || String(ticketId),
    title,
    priority: input.priority,
    projectCode: location.vosProjectCode,
    submittedAt: nowIso(),
    status: text(data.customerStatus) || 'SUBMITTED'
  }
}

// ---------------------------------------------------------------- afterwards

/** Reads where the analysis' tickets stand now; one the server doesn't answer for stays as it was. */
export async function refreshTickets(id: string): Promise<void> {
  const tickets = agent.getMeta(id)?.tickets
  if (!tickets?.length) return
  const server = await ticketServer()
  const statuses = new Map<number, string>()
  for (const { ticketId } of tickets) {
    const data = await call(server, `${API}/cases/detail`, { ticketId }).catch(() => null)
    const ticket = data && isRec(data.ticket) ? data.ticket : data
    const status = text(ticket?.customerStatus)
    if (status) statuses.set(ticketId, status)
  }
  // read again: one may have been submitted meanwhile
  const now = agent.getMeta(id)?.tickets ?? []
  const next = now.map((k) => ({ ...k, status: statuses.get(k.ticketId) ?? k.status }))
  if (next.some((k, i) => k.status !== now[i].status)) await agent.setTickets(id, next)
}

/**
 * Opens VOS's Ticket Submission, with the ticket's number on the clipboard: VOS can't be sent to one
 * ticket, but its search box finds it by that number.
 */
export async function openTicketInVos(caseNo: string): Promise<void> {
  if (!app.getApplicationNameForProtocol('vos://'))
    throw new Error(t('The VOS app is not installed on this computer'))
  clipboard.writeText(caseNo)
  await shell.openExternal('vos://open?appID=ticketing')
}
