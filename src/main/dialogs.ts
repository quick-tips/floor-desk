// Native dialogs, on the app's window when it has one.

import {
  BrowserWindow,
  dialog,
  type MessageBoxOptions,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { promises as fsp } from 'fs'
import { t } from '../shared/i18n'
import { safeFileName } from './util'

const owner = (): BrowserWindow | undefined =>
  BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

/** Asks for files or folders; none when it is cancelled. */
export async function pickPaths(opts: OpenDialogOptions): Promise<string[]> {
  const w = owner()
  const r = await (w ? dialog.showOpenDialog(w, opts) : dialog.showOpenDialog(opts))
  return r.canceled ? [] : r.filePaths
}

/** Asks where to save a file; null when it is cancelled. */
export async function pickSavePath(opts: SaveDialogOptions): Promise<string | null> {
  const w = owner()
  const r = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts))
  return r.canceled ? null : r.filePath || null
}

/** Shows a message and resolves with the button clicked, as its place in `buttons`. */
export async function showMessage(opts: MessageBoxOptions): Promise<number> {
  const w = owner()
  const r = await (w ? dialog.showMessageBox(w, opts) : dialog.showMessageBox(opts))
  return r.response
}

/** Asks a yes-or-no question; `okLabel` is the button that means yes. */
export async function confirm(
  message: string,
  detail?: string,
  okLabel = t('OK')
): Promise<boolean> {
  const clicked = await showMessage({
    type: 'question',
    buttons: [okLabel, t('Cancel')],
    defaultId: 0,
    cancelId: 1,
    message,
    detail
  })
  return clicked === 0
}

/** Saves Markdown where the user picks, offering `name` as its name; null when it is cancelled. */
export async function saveMarkdown(
  title: string,
  name: string,
  text: string
): Promise<string | null> {
  const file = await pickSavePath({
    title,
    defaultPath: safeFileName(`${name}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }]
  })
  if (file) await fsp.writeFile(file, text, 'utf8')
  return file
}
