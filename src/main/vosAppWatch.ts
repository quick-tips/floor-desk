// Notices when the VOS app installed on this computer signs in to another VOS server, the sign that
// this computer is now at another site, and offers what to do: create a location for a server no
// location has, or switch to the location that has it (or switches by itself, with
// Settings.vosAppAutoSwitch, and says so with the way back). The window shows the offer; a system
// notification points to it when the window isn't in front. Settings → VOS turns it off.

import { app, BrowserWindow, Notification } from "electron";
import { promises as fsp } from "fs";
import { join } from "path";
import { ALL_LOCATIONS, type Settings, type VosAppPrompt } from "../shared/types";
import { t } from "../shared/i18n";
import { getSettings, setActiveLocation } from "./settings";
import { broadcast, errMsg, paths, readJson, writeJson } from "./util";
import { detectFromVosApp, sameVosServer, vosAppConfigFiles } from "./vos";

/** How often the VOS app's config.json is looked at; it is read only when it changed. */
const CHECK_MS = 15_000
/** How long "Switched to …" stays after switching by itself. */
const SWITCHED_SHOWN_MS = 30_000

/** The server the VOS app was last seen on, kept so a sign-in while this app was closed counts. */
const stateFile = (): string => join(paths.data, 'vos-app-server.json')

let prompt: VosAppPrompt | null = null
/** The config files' modification times when last read. */
let stamp = ''
let checking = false
/** Kept referenced: a notification that is garbage-collected no longer answers its click. */
let shown: Notification | null = null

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
  if (p.kind === 'create') {
    return !s.locations.some((l) => sameVosServer(l.vosServer, p.detected.server))
  }
  // "Switched to …" while it is still so; "Switch to …" until it is so.
  if (p.kind === 'switched') return s.activeLocationId === p.locationId
  return s.activeLocationId !== p.locationId && s.locations.some((l) => l.id === p.locationId)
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
    const d = await detectFromVosApp()
    if (!d) return
    const saved = await readJson<{ server?: unknown } | null>(stateFile(), null)
    const last = typeof saved?.server === 'string' ? saved.server : null
    if (last !== null && sameVosServer(last, d.server)) return
    // Kept up to date while turned off too, so turning it on doesn't bring up an old sign-in.
    await writeJson(stateFile(), { server: d.server })
    const s = await getSettings()
    if (!s.vosAppPrompts) return
    const loc = s.locations.find((l) => sameVosServer(l.vosServer, d.server))
    let next: VosAppPrompt | null = null
    if (!loc) {
      next = { kind: 'create', detected: d }
    } else if (
      // Not on the first look (nothing seen before: no change), nor while all locations are listed.
      last !== null &&
      s.activeLocationId !== loc.id &&
      s.activeLocationId !== ALL_LOCATIONS
    ) {
      const to = { detected: d, locationId: loc.id, locationName: loc.name }
      if (s.vosAppAutoSwitch) {
        const previous = s.locations.find((l) => l.id === s.activeLocationId)
        await setActiveLocation(loc.id)
        next = {
          kind: 'switched',
          ...to,
          previousId: previous?.id ?? '',
          previousName: previous?.name ?? ''
        }
      } else {
        next = { kind: 'switch', ...to }
      }
    }
    if (!next) return
    prompt = next
    broadcast('vosApp:prompt')
    if (!atStartup) notify(next)
    if (next.kind === 'switched') {
      const it = next
      setTimeout(() => {
        if (prompt === it) dismissVosAppPrompt()
      }, SWITCHED_SHOWN_MS).unref()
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
            'The VOS app signed in to {server}, which no location uses. Create a location for it?',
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
