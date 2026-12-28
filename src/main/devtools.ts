import { BrowserWindow } from "electron";
import { is } from "@electron-toolkit/utils";

/** Whether Developer Tools may be opened (Settings → Developer tools). Set from the settings. */
let enabled = is.dev

/** Applies the setting: turned off, Developer Tools already open in any window are closed. */
export function setDevToolsEnabled(on: boolean): void {
  enabled = on
  if (on) return
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.webContents.isDevToolsOpened()) w.webContents.closeDevTools()
  }
}

/**
 * The window's keyboard shortcuts, in place of electron-toolkit's watchWindowShortcuts: F12 and
 * Ctrl+Shift+I (Cmd+Option+I) toggle Developer Tools while the setting allows them; reload is
 * blocked in packaged builds and the zoom shortcuts everywhere, as before. Developer Tools opened
 * any other way (the hidden View menu) are closed again while the setting is off.
 */
export function watchWindowShortcuts(window: BrowserWindow): void {
  const { webContents } = window
  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const mod = input.control || input.meta
    const devToolsKey =
      input.code === 'F12' ||
      (input.code === 'KeyI' && ((input.alt && input.meta) || (input.control && input.shift)))
    if (devToolsKey) {
      event.preventDefault()
      if (!enabled) return
      if (webContents.isDevToolsOpened()) webContents.closeDevTools()
      else webContents.openDevTools({ mode: 'undocked' })
      return
    }
    if (!is.dev && input.code === 'KeyR' && mod) event.preventDefault()
    if (input.code === 'Minus' && mod) event.preventDefault()
    if (input.code === 'Equal' && input.shift && mod) event.preventDefault()
  })
  webContents.on('devtools-opened', () => {
    if (!enabled) webContents.closeDevTools()
  })
}
