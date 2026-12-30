import type { SiteTicket, SiteTicketDetail } from "../../../shared/types";
import { ipcError } from "./format";
import { api } from "./hooks";
import { t, tl } from "./i18n";
import { type Store, storeOf } from "./store";

/** Something read from the ticket server: as last read, while it is read again or can't be. */
interface Loaded<T> {
  data: T | null
  loading: boolean
  error: string
}

/** What was read, by location and by ticket: there at once when a page is opened again. */
export const ticketLists = storeOf<Loaded<SiteTicket[]>>({ data: null, loading: false, error: '' })
export const ticketDetails = storeOf<Loaded<SiteTicketDetail>>({
  data: null,
  loading: false,
  error: ''
})

async function load<T>(
  store: Store<Loaded<T>>,
  key: string,
  read: () => Promise<T>
): Promise<void> {
  if (store.get(key).loading) return
  store.patch(key, { loading: true })
  try {
    store.set(key, { data: await read(), loading: false, error: '' })
  } catch (e) {
    store.patch(key, { loading: false, error: ipcError(e) })
  }
}

export const loadTickets = (locationId: string): Promise<void> =>
  load(ticketLists, locationId, () => api.listSiteTickets(locationId))

export const loadTicket = (ticketId: number): Promise<void> =>
  load(ticketDetails, String(ticketId), () => api.getSiteTicket(ticketId))

/** Where a ticket stands, in VOS's words (its customerStatus). */
const STATUS: Record<string, [label: string, color: string]> = {
  DRAFT: [tl('Draft'), '#8e8e93'],
  SUBMITTED: [tl('Submitted'), '#007aff'],
  ACCEPTED: [tl('Accepted'), '#007aff'],
  PROCESSING: [tl('Processing'), '#ff9f0a'],
  WAITING_CUSTOMER: [tl('Waiting for customer'), '#ff9f0a'],
  SOLUTION_PROVIDED: [tl('Solution provided'), '#30a46c'],
  RESOLVED: [tl('Resolved'), '#30a46c'],
  CLOSED: [tl('Closed'), '#8e8e93'],
  CANCELLED: [tl('Cancelled'), '#8e8e93']
}

/** A status to show; one this app doesn't know is shown as the ticket server sent it. */
export function ticketStatus(status: string): { label: string; color: string } {
  const known = STATUS[status]
  return known ? { label: t(known[0]), color: known[1] } : { label: status, color: '#8e8e93' }
}

/** Nothing more is to come. A solution provided is still to be accepted, so it isn't yet. */
export const isTicketClosed = (status: string): boolean =>
  ['RESOLVED', 'CLOSED', 'CANCELLED'].includes(status)

const CATEGORIES: Record<string, string> = {
  VEHICLE_SOFTWARE: tl('Vehicle software'),
  HARDWARE_REPAIR: tl('Hardware repair')
}

export const ticketCategory = (category: string): string =>
  CATEGORIES[category] ? t(CATEGORIES[category]) : category

/** What the ticket server calls the events it writes, which it does in Chinese only. */
const EVENTS: Record<string, string> = {
  工单已创建: tl('Ticket submitted'),
  工单开始处理: tl('Work on it started'),
  解决方案已提供: tl('Solution provided'),
  问题已升级处理: tl('Escalated'),
  专项团队已接收: tl('Received by the specialist team'),
  专项团队处理中: tl('The specialist team is working on it'),
  专项处理完成: tl('The specialist team is done')
}

export const ticketEvent = (title: string): string => (EVENTS[title] ? t(EVENTS[title]) : title)

/** An event's text that only names internal states ("ASSIGNED -> TE_PROCESSING"): its title says it. */
export const isStateChange = (content: string): boolean =>
  /^[A-Z][A-Z0-9_]*(\s*(->|→)\s*[A-Z][A-Z0-9_]*)?$/.test(content)
