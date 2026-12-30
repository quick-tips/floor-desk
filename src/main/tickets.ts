// Tickets to the support team: submitted from an analysis, and every ticket of a site's project as
// VOS's Ticket Submission lists them (the Tickets page). They go where that app sends its own: the
// VOS cloud server, which it lists each project's tickets from. A ticket submitted here is therefore
// in VOS → Ticket Submission, for anyone signed in to the site, and one submitted there is here.
//
// Endpoints (taken from VOS's "ticketing" web app 1.4.0), on the VOS app's cloud server:
//   POST /api/external/ticket/attachments/presign-put  {fileName, fileSize, contentType, expireSeconds}
//   PUT  <the presigned address it answers with>       the file's bytes
//   POST /api/external/ticket/cases                    the ticket   -> {ticketId, caseNo, customerStatus…}
//   POST /api/external/ticket/cases/list               {projectCode, pageNum, pageSize}
//                                                      -> {records: [ticket], current, pages, total}
//   POST /api/external/ticket/cases/detail             {ticketId}
//                                -> {ticket: {…}, description, attachments, comments, timelines}
//   GET  /api/external/ticket/attachments/<id>/download -> 302 to the file
// Bodies are sent as {encryptedData, iv}: the JSON under AES-256-CBC, with the key every VOS app
// carries. It is read from the VOS app installed on this computer, never kept here. Answers are
// plain JSON: {code: 200, message, data}. There is no sign-in. Times come without a zone, on the
// server's clock (UTC+8), but the fault time as it was entered.

import { app, clipboard, net, session, shell } from 'electron'
import { createCipheriv, randomBytes } from 'crypto'
import { openAsBlob, promises as fsp } from 'fs'
import { basename, join } from 'path'
import {
  ALL_LOCATIONS,
  type AnalysisMeta,
  type AnalysisTicket,
  type Dump,
  type Location,
  type SiteTicket,
  type SiteTicketComment,
  type SiteTicketDetail,
  type SiteTicketEvent,
  type SiteTicketFile,
  TICKET_PRIORITIES,
  type TicketInput,
  type TicketProgress,
  type TicketSetup
} from '../shared/types'
import { t } from '../shared/i18n'
import { collectedEpoch, robotClock, wallHere, wallToMs } from '../shared/vos'
import * as agent from './agent'
import { pickSavePath } from './dialogs'
import { archiveName, exportDump } from './dumpExport'
import { cancelJob, getDump, getJobs, runJob, setJobProgress } from './library'
import { listMedia } from './media'
import { getSettings } from './settings'
import { broadcast, errMsg, formatBytes, isRec, nowIso, type Rec } from './util'
import { vosCloudServer, vosResourceDirs } from './vos'

const API = '/api/external/ticket'
const TIMEOUT_MS = 15000
/** How long a presigned upload address stays valid, as VOS asks for. */
const PRESIGN_SECONDS = 600
/** Waits between tries of a step that can be repeated safely (as VOS does). */
const RETRY_MS = [1000, 3000]
/** The most tickets the server lists at once, whatever it is asked for. */
const LIST_PAGE_SIZE = 500
/** A download that brings nothing for this long gives up. */
const DOWNLOAD_STALL_MS = 60000
/** An upload slower than this gives up. */
const MIN_UPLOAD_BYTES_PER_S = 64 * 1024

/**
 * What every file is sent as, whatever it is: the ticket server refused text/markdown and
 * application/gzip ("Invalid parameter"), and this is what VOS's own uploads went through as.
 */
const CONTENT_TYPE = 'application/octet-stream'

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
  return retrying(signal, async () => {
    const p = await call(
      s,
      `${API}/attachments/presign-put`,
      { fileName: name, fileSize: size, contentType: CONTENT_TYPE, expireSeconds: PRESIGN_SECONDS },
      { signal }
    )
    const url = text(p.url) || text(p.putUrl) || text(p.uploadUrl)
    if (!url) throw new Error(t('The ticket server gave no address to upload to'))
    const headers = new Headers({ 'Content-Type': CONTENT_TYPE })
    // fetch sets these two itself
    for (const [k, v] of Object.entries(isRec(p.headers) ? p.headers : {}))
      if (!/^(host|content-length)$/i.test(k)) headers.set(k, String(v))
    const limit = Math.max(120e3, Math.ceil((size / MIN_UPLOAD_BYTES_PER_S) * 1000))
    // Node's fetch, not net.fetch: it streams the file from disk with its length known, where
    // net.fetch gathers the whole body in memory first (a dump's logs can be hundreds of MB)
    const res = await fetch(url, {
      method: text(p.method) || 'PUT',
      headers,
      body: await openAsBlob(path, { type: CONTENT_TYPE }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(limit)])
    })
    await res.arrayBuffer().catch(() => undefined)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return {
      uploadId: p.uploadId,
      fileName: p.fileName || name,
      fileSize: p.fileSize || size,
      contentType: p.contentType || CONTENT_TYPE,
      r2Bucket: p.r2Bucket,
      r2ObjectKey: p.r2ObjectKey,
      r2Etag: res.headers.get('etag') || p.r2Etag
    }
  })
}

// ---------------------------------------------------------------- the form

/**
 * What the ticket says before the user edits it, kept short: what happened, to which robot, when and
 * where. The rest (evidence, on-site checks) is in the report, which can go with it.
 */
function draftDescription(meta: AnalysisMeta, dump: Dump | undefined): string {
  const f = meta.findings
  const robot = [meta.robotTypeName, dump?.ip].filter(Boolean).join(' · ')
  const where = f?.qr
    ? t('QR {qr}', { qr: f.qr })
    : f?.position && `x ${f.position.x}, y ${f.position.y} mm`
  const lines: (string | null)[] = [
    f?.cause ?? meta.title,
    '',
    `${t('Robot')}: ${robot}`,
    f?.codes.length ? `${t('Fault codes')}: ${f.codes.join(', ')}` : null,
    f?.at ? `${t('Time')}: ${t('{at} robot clock', { at: f.at })}` : null,
    where ? `${t('Position')}: ${where}` : null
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
  const meta = await agent.metaOf(id)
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
    await agent.setTickets(id, [...((await agent.getMeta(id))?.tickets ?? []), ticket])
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
  const tickets = (await agent.getMeta(id))?.tickets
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
  const now = (await agent.getMeta(id))?.tickets ?? []
  const next = now.map((k) => ({ ...k, status: statuses.get(k.ticketId) ?? k.status }))
  if (next.some((k, i) => k.status !== now[i].status)) await agent.setTickets(id, next)
}

// ---------------------------------------------------------------- a site's tickets

/** A time on the ticket server's clock ("2026-12-24T03:47:39", UTC+8) as ISO; '' without one. */
function serverTime(v: unknown): string {
  const s = text(v).replace(' ', 'T')
  if (!s) return ''
  const at = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s}+08:00`)
  return Number.isNaN(at.getTime()) ? '' : at.toISOString()
}

const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRec) : [])

const siteTicket = (r: Rec): SiteTicket => ({
  ticketId: Number(r.ticketId),
  caseNo: text(r.caseNo) || String(r.ticketId),
  title: text(r.title),
  description: text(r.feedbackContent),
  priority: text(r.priority),
  status: text(r.customerStatus),
  category: text(r.category),
  submitterName: text(r.submitterName),
  submitterEmail: text(r.submitterEmail),
  assigneeName: text(r.assigneeName),
  occurredAt: text(r.problemOccurredAt).replace('T', ' '),
  createdAt: serverTime(r.createTime),
  updatedAt: serverTime(r.updateTime),
  projectCode: text(r.projectCode)
})

const ticketFile = (r: Rec): SiteTicketFile => ({
  id: Number(r.id),
  name: text(r.fileName),
  size: Number(r.fileSize) || 0
})

/** The same call VOS makes to tell the two sides of a conversation apart. */
function fromCustomer(r: Rec): boolean {
  const role = (text(r.operatorRole) || text(r.createdByRole)).toUpperCase()
  if (role) return role === 'CUSTOMER'
  return ['CUSTOMER_COMMENT', 'EXTERNAL'].includes(text(r.commentType).toUpperCase())
}

async function projectTickets(server: Server, projectCode: string): Promise<SiteTicket[]> {
  const page = (pageNum: number): Promise<Rec> =>
    call(server, `${API}/cases/list`, { projectCode, pageNum, pageSize: LIST_PAGE_SIZE })
  const first = await page(1)
  const more = Array.from({ length: Math.max(0, (Number(first.pages) || 1) - 1) }, (_, i) =>
    page(i + 2)
  )
  return [first, ...(await Promise.all(more))].flatMap((p) => recs(p.records).map(siteTicket))
}

/** Every ticket of a location's VOS project, newest first; of every known project for all of them. */
export async function listSiteTickets(locationId: string): Promise<SiteTicket[]> {
  const { locations } = await getSettings()
  const asked =
    locationId === ALL_LOCATIONS ? locations : locations.filter((l) => l.id === locationId)
  const codes = new Set(asked.map((l) => l.vosProjectCode).filter(Boolean))
  if (!codes.size) {
    throw new Error(
      asked.length === 1
        ? noProject(asked[0])
        : t('No location has a VOS project code yet, so there is no project to list tickets of.')
    )
  }
  const server = await ticketServer()
  const lists = await Promise.all([...codes].map((code) => projectTickets(server, code)))
  // a ticket that came in between two pages would be on both
  const byId = new Map(lists.flat().map((k) => [k.ticketId, k]))
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function getSiteTicket(ticketId: number): Promise<SiteTicketDetail> {
  const data = await call(await ticketServer(), `${API}/cases/detail`, { ticketId })
  if (!isRec(data.ticket)) throw new Error(t('The ticket server has no such ticket'))
  const ticket = siteTicket(data.ticket)
  const comments = recs(data.comments)
  const isSolution = (c: Rec): boolean => text(c.commentType).toUpperCase() === 'SOLUTION'
  return {
    ticket: { ...ticket, description: text(data.description) || ticket.description },
    solution:
      text(data.ticket.customerConclusion) || text(comments.filter(isSolution).at(-1)?.content),
    // the comments' files are listed with them
    files: recs(data.attachments)
      .filter((a) => a.bizType === 'TICKET')
      .map(ticketFile),
    comments: comments
      .filter((c) => !isSolution(c))
      .map((c): SiteTicketComment => ({
        id: Number(c.id),
        content: text(c.content),
        fromCustomer: fromCustomer(c),
        internal: c.visibleToCustomer === false,
        at: serverTime(c.createTime),
        files: recs(c.attachments).map(ticketFile)
      }))
      .sort((a, b) => a.at.localeCompare(b.at)),
    history: recs(data.timelines)
      .map((e): SiteTicketEvent => ({
        id: Number(e.id),
        title: text(e.eventTitle),
        content: text(e.eventContent),
        at: serverTime(e.createTime)
      }))
      .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)
  }
}

/**
 * Downloads a ticket's file to where the user picks, as a job in the jobs list (logs can be
 * hundreds of MB). Resolves with its path, or null when it was cancelled.
 */
export async function downloadTicketFile(file: SiteTicketFile): Promise<string | null> {
  if (!Number.isSafeInteger(file.id)) throw new Error('Invalid file')
  const name = basename(file.name).replace(/[<>:"/\\|?*]/g, '_') || `attachment-${file.id}`
  const { url } = await ticketServer()
  const dest = await pickSavePath({ title: t('Save file'), defaultPath: name })
  if (!dest) return null
  const job = await runJob(
    'vos',
    t('Download {name}', { name }),
    async (j, signal) => {
      await download(`${url}${API}/attachments/${file.id}/download`, dest, signal, (got, total) =>
        setJobProgress(
          j,
          total ? got / total : undefined,
          total
            ? t('{got} of {total}', { got: formatBytes(got), total: formatBytes(total) })
            : formatBytes(got)
        )
      )
      j.outputPath = dest
    },
    { cancellable: true }
  )
  if (job.status === 'error') throw new Error(job.error)
  return job.status === 'done' ? dest : null
}

/** Streams a file to `dest`, which stays as it was unless all of it arrives. */
async function download(
  url: string,
  dest: string,
  signal: AbortSignal,
  onProgress: (got: number, total: number) => void
): Promise<void> {
  const stalled = new AbortController()
  let timer: NodeJS.Timeout | undefined
  const arm = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => stalled.abort(), DOWNLOAD_STALL_MS)
  }
  const part = `${dest}.${randomBytes(4).toString('hex')}.part`
  arm()
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, stalled.signal]) })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length')) || 0
    const fh = await fsp.open(part, 'wx')
    let got = 0
    try {
      for await (const chunk of res.body) {
        arm()
        await fh.writeFile(chunk)
        got += chunk.length
        onProgress(got, total)
      }
    } finally {
      await fh.close()
    }
    await fsp.rename(part, dest)
  } catch (e) {
    await fsp.rm(part, { force: true }).catch(() => undefined)
    if (!stalled.signal.aborted) throw e
    throw new Error(t('no answer in {n} s', { n: DOWNLOAD_STALL_MS / 1000 }), { cause: e })
  } finally {
    clearTimeout(timer)
  }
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
