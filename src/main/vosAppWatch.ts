// Notices when the VOS app installed on this computer signs in to another VOS server, the sign that
// this computer is now at another site. Each location is one VOS server, and each VOS server has its
// own project code (GET /project/info), so the code says which site it is: the same one, one
// visited before (switch to its location, or offer to), or a new one (offer to add it as a
// location, named after its VOS project). With Settings.vosAppAutoSwitch it switches by itself and
// says so with the way back. The window shows the offer; a system notification points to it when the
// window isn't in front. Settings → VOS turns it off.

import { app, BrowserWindow, Notification } from 'electron'
import { promises as fsp } from 'fs'
import { join } from 'path'
import {
  ALL_LOCATIONS,
  type Location,
  type Settings,
  type VosAppDetected,
  type VosAppPrompt
} from '../shared/types'
import { t } from '../shared/i18n'
import { isTimeZone } from '../shared/timezone'
import {
  getSettings,
  noteVosProject,
  projectName,
  saveLocation,
  setActiveLocation
} from './settings'
import { broadcast, errMsg, paths, readJson, writeJson } from './util'
import { readProject, readVosAppLogin, resetSession, sameVosServer, vosAppConfigFiles } from './vos'

/** How often the VOS app's config.json is looked at; it is read only when it changed. */
const CHECK_MS = 15_000
/** How long "Switched to …" stays after switching. */
const SWITCHED_SHOWN_MS = 30_000

/**
 * The VOS app's last sign-in looked at, kept so a sign-in while this app was closed counts: its
 * server, the project code that server answered with ('' if it didn't) and VosAppLogin.signIn.
 */
interface Seen {
  server?: string
  projectCode?: string
  signIn?: string
}

const stateFile = (): string => join(paths.data, 'vos-app-server.json')

let prompt: VosAppPrompt | null = null
/** The config files' modification times when last read. */
let stamp = ''
let checking = false
/** Kept referenced: a notification that is garbage-collected no longer answers its click. */
let shown: Notification | null = null

/**
 * The location of the VOS server the VOS app signed in to: the one with its project code; without
 * a code (on either side), the one with its address.
 */
function locationOf(locations: Location[], d: VosAppDetected): Location | undefined {
  if (d.projectCode) {
    const own = locations.find((l) => l.vosProjectCode === d.projectCode)
    if (own) return own
  }
  return locations.find(
    (l) => (!d.projectCode || !l.vosProjectCode) && sameVosServer(l.vosServer, d.server)
  )
}

/** The offer to show, or null: none, turned off, or done another way (location made, switched). */
export async function getVosAppPrompt(): Promise<VosAppPrompt | null> {
  if (prompt && !stillHolds(prompt, await getSettings())) prompt = null
  return prompt
}

/** Hides the offer until the VOS app signs in to another server. */
export function dismissVosAppPrompt(): void {
  shown?.close()
  shown = null
  if (!prompt) return
  prompt = null
  broadcast('vosApp:prompt')
}

function stillHolds(p: VosAppPrompt, s: Settings): boolean {
  if (!s.vosAppPrompts) return false
  if (p.kind === 'create') return !locationOf(s.locations, p.detected)
  // "Switched to …" while it is still so; "Switch to …" until it is so.
  if (p.kind === 'switched') return s.activeLocationId === p.locationId
  return s.activeLocationId !== p.locationId && s.locations.some((l) => l.id === p.locationId)
}

/** Shows an offer, pointing to it with a system notification unless `quiet`. */
function show(next: VosAppPrompt, quiet: boolean): void {
  prompt = next
  broadcast('vosApp:prompt')
  if (!quiet) notify(next)
  if (next.kind === 'switched') {
    setTimeout(() => {
      if (prompt === next) dismissVosAppPrompt()
    }, SWITCHED_SHOWN_MS).unref()
  }
}

/** Switches to a location and says so ("Switched to …"), with the way back. */
async function switchTo(loc: Location, d: VosAppDetected, quiet: boolean): Promise<void> {
  const before = await getSettings()
  const previous = before.locations.find((l) => l.id === before.activeLocationId)
  await setActiveLocation(loc.id)
  show(
    {
      kind: 'switched',
      detected: d,
      locationId: loc.id,
      locationName: loc.name,
      previousId: previous?.id ?? '',
      previousName: previous?.name ?? ''
    },
    quiet
  )
}

/**
 * Adds the new site the VOS app signed in to as a location (the "New VOS site" offer) and switches
 * to it: its server and user are the VOS app's, its name and code its VOS project's, and its time
 * zone this computer's, which is at the site.
 */
export async function addVosAppLocation(): Promise<Location> {
  const p = prompt
  if (!p || p.kind !== 'create') throw new Error(t('The VOS app is no longer at a new site'))
  const d = p.detected
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const { location } = await saveLocation({
    id: '',
    name: d.name || d.projectCode || d.server,
    libraryDir: '',
    vosServer: d.server,
    vosProtocol: d.protocol,
    vosUser: d.user,
    vosCertFingerprint: '',
    vosProjectCode: d.projectCode,
    floorPicksServer: '',
    floorPicksUser: '',
    timeZone: zone && isTimeZone(zone) ? zone : '',
    notes: ''
  })
  await switchTo(location, d, true)
  return location
}

async function configStamp(): Promise<string> {
  const times = await Promise.all(
    vosAppConfigFiles().map((f) =>
      fsp.stat(f).then(
        (st) => String(st.mtimeMs),
        () => ''
      )
    )
  )
  return times.join('|')
}

/** `atStartup`: the window is opening anyway, so no system notification. */
async function check(atStartup = false): Promise<void> {
  if (checking) return
  checking = true
  try {
    const now = await configStamp()
    if (now === stamp) return
    stamp = now
    const login = await readVosAppLogin()
    if (!login) return
    const last = await readJson<Seen | null>(stateFile(), null)
    // The config also changes for other reasons: only a new sign-in is looked at.
    if (last?.signIn === login.signIn) return
    const project = await readProject(login.server, login.protocol).catch(() => null)
    const d: VosAppDetected = {
      server: login.server,
      protocol: login.protocol,
      user: login.user,
      projectCode: project?.code ?? '',
      name: project ? projectName(project) : login.name
    }
    // Kept up to date while turned off too, so turning it on doesn't bring up an old sign-in.
    await writeJson(stateFile(), {
      server: d.server,
      projectCode: d.projectCode,
      signIn: login.signIn
    } satisfies Seen)

    let s = await getSettings()
    let loc = locationOf(s.locations, d)
    if (loc && project) {
      // its code once its server answers; its address when its VOS server moved
      const moved = !sameVosServer(loc.vosServer, d.server)
      const noted = await noteVosProject(
        loc.id,
        project,
        moved ? { server: d.server, protocol: d.protocol } : undefined
      )
      if (noted) {
        if (moved) resetSession(loc.id)
        s = await getSettings()
        loc = noted
      }
    }

    // The same site as at the last sign-in: nothing to offer (it was offered then).
    const sameSite =
      last !== null &&
      (d.projectCode && last.projectCode
        ? d.projectCode === last.projectCode
        : sameVosServer(last.server ?? '', d.server))
    if (sameSite || !s.vosAppPrompts) return
    if (!loc) {
      show({ kind: 'create', detected: d }, atStartup)
    } else if (
      // Not on the first look (nothing seen before: no change), nor while all locations are listed.
      last !== null &&
      s.activeLocationId !== loc.id &&
      s.activeLocationId !== ALL_LOCATIONS
    ) {
      if (s.vosAppAutoSwitch) await switchTo(loc, d, atStartup)
      else {
        show({ kind: 'switch', detected: d, locationId: loc.id, locationName: loc.name }, atStartup)
      }
    }
  } catch (e) {
    console.error('VOS app watch:', errMsg(e))
  } finally {
    checking = false
  }
}

/** A system notification pointing to the offer, when no window of this app is in front. */
function notify(p: VosAppPrompt): void {
  if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
  const site = p.detected.name || p.detected.server
  shown?.close()
  shown = new Notification(
    p.kind === 'create'
      ? {
          title: t('New VOS site: {site}', { site }),
          body: t(
            'The VOS app signed in to {server}, a VOS server no location has. Add it as a location?',
            { server: p.detected.server }
          )
        }
      : p.kind === 'switch'
        ? {
            title: t('The VOS app is at {name}', { name: p.locationName }),
            body: t('The VOS app signed in to the VOS server of {name}. Switch FloorDesk to it?', {
              name: p.locationName
            })
          }
        : {
            title: t('Switched to {name}', { name: p.locationName }),
            body: t(
              'The VOS app signed in to the VOS server of {name}, so FloorDesk switched to it.',
              { name: p.locationName }
            )
          }
  )
  shown.on('click', () => {
    const w = BrowserWindow.getAllWindows()[0]
    if (!w || w.isDestroyed()) return
    if (w.isMinimized()) w.restore()
    w.show()
    w.focus()
  })
  shown.show()
}

export function initVosAppWatch(): void {
  void check(true)
  setInterval(() => void check(), CHECK_MS).unref()
  app.on('browser-window-focus', () => void check())
}
