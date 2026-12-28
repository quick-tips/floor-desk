import { BrowserWindow, dialog, shell } from 'electron'
import { promises as fsp } from 'fs'
import { homedir } from 'os'
import { extname, isAbsolute, join, normalize } from 'path'
import { fileURLToPath } from 'url'
import { agentKindOf } from '../shared/types'
import * as agent from './agent'
import * as library from './library'
import { exists } from './util'
import { t } from '../shared/i18n'

/*
 * Links and paths an agent writes in its messages and its report, opened from the app: a file://
 * URL, an absolute path, or a path relative to where it worked: report.md in its workspace,
 * scripts/report.py in its skill snapshot, nav_process/nav_hmi.log or params-v9.json somewhere in
 * the dump (whose logs sit a folder or two down), or in another dump it read.
 */

/** Opened with their default app these would run, not show: they are shown in their folder. */
const RUNNABLE = new Set(
  [
    'exe',
    'com',
    'bat',
    'cmd',
    'ps1',
    'psm1',
    'vbs',
    'vbe',
    'js',
    'jse',
    'wsf',
    'wsh',
    'msi',
    'msp',
    'scr',
    'hta',
    'lnk',
    'url',
    'reg',
    'cpl',
    'jar',
    'py',
    'pyw',
    'sh',
    'app',
    'command'
  ].map((e) => `.${e}`)
)

/** A folder's files and folders, kept a while: dumps hold thousands of camera frames. */
const INDEX_TTL = 30_000
const INDEX_MAX = 50_000
const INDEX_DEPTH = 8
const indexes = new Map<string, { at: number; list: Promise<{ rel: string[]; lower: string[] }> }>()

/** The path a link or code span names: file:// URLs, Git Bash's /c/…, ~ and a :line suffix undone. */
function pathOf(target: string): string | null {
  let t = target
    .trim()
    .replace(/^<(.*)>$/, '$1')
    .replace(/^["'`](.*)["'`]$/, '$1')
  if (!t) return null
  if (/^file:/i.test(t)) {
    try {
      // file://C:/… with two slashes would name a server called C:
      t = fileURLToPath(t.replace(/^file:\/\/([A-Za-z]:)/i, 'file:///$1'))
    } catch {
      return null
    }
  } else {
    if (/^[a-z][a-z0-9+.-]+:/i.test(t)) return null // http:, mailto:, …; C: has one letter
    t = t.replace(/[?#].*$/, '')
    if (t.includes('%')) {
      try {
        t = decodeURI(t)
      } catch {
        // a % that is part of the name
      }
    }
  }
  t = t.replace(/:\d+(?::\d+)?$/, '')
  if (process.platform === 'win32') {
    const bash = /^\/([a-zA-Z])(\/.*)?$/.exec(t)
    if (bash) t = `${bash[1].toUpperCase()}:${bash[2] ?? '/'}`
  }
  if (/^~[\\/]/.test(t)) t = join(homedir(), t.slice(2))
  return t ? normalize(t) : null
}

/** Where an analysis' relative paths are looked for: its workspace, its skill, its dump, others it read. */
async function basesOf(analysisId: string | null): Promise<string[]> {
  const meta = analysisId ? agent.getMeta(analysisId) : undefined
  if (!meta) return []
  const skills = agent.skillsDirFor(meta.workspace, agentKindOf(meta.agent))
  const skillDirs = await fsp
    .readdir(skills, { withFileTypes: true })
    .then((es) => es.filter((e) => e.isDirectory()).map((e) => join(skills, e.name)))
    .catch(() => [])
  const dump = (await library.getDump(meta.dumpId))?.path ?? meta.dumpPath
  return [meta.workspace, ...skillDirs, dump, ...(meta.extraDumps ?? []).map((d) => d.path)]
}

/** The files and folders under `root`, shallowest first, as /-separated relative paths. */
function indexOf(root: string): Promise<{ rel: string[]; lower: string[] }> {
  const hit = indexes.get(root)
  if (hit && Date.now() - hit.at < INDEX_TTL) return hit.list
  const list = (async () => {
    const rel: string[] = []
    let level = ['']
    for (
      let depth = 0;
      depth < INDEX_DEPTH && level.length > 0 && rel.length < INDEX_MAX;
      depth++
    ) {
      const next: string[] = []
      const found = await Promise.all(
        level.map((dir) =>
          fsp
            .readdir(join(root, dir), { withFileTypes: true })
            .then((es) => es.map((e) => ({ dir, e })))
            .catch(() => [])
        )
      )
      for (const { dir, e } of found.flat()) {
        // .claude/.agents in the workspace are the skill snapshot, searched as a base of its own
        if (e.name.startsWith('.')) continue
        const p = dir ? `${dir}/${e.name}` : e.name
        rel.push(p)
        if (e.isDirectory()) next.push(p)
      }
      level = next
    }
    return { rel, lower: rel.map((r) => r.toLowerCase()) }
  })()
  indexes.set(root, { at: Date.now(), list })
  return list
}

/** Where a link or path the agent wrote is on this computer, or null when it is nowhere to be found. */
export async function resolveLink(
  analysisId: string | null,
  target: string,
  bases?: string[]
): Promise<string | null> {
  const p = pathOf(target)
  if (!p) return null
  if (isAbsolute(p)) return (await exists(p)) ? p : null
  const dirs = bases ?? (await basesOf(analysisId))
  for (const base of dirs) {
    const full = join(base, p)
    if (await exists(full)) return full
  }
  // a file named without the folders it is in (params-v9.json, nav_process/nav_hmi.log)
  const want = p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (!want || want.split('/').includes('..')) return null
  for (const base of dirs) {
    const { rel, lower } = await indexOf(base)
    const i = lower.findIndex((f) => f === want || f.endsWith(`/${want}`))
    if (i >= 0) return join(base, rel[i])
  }
  return null
}

export async function resolveLinks(
  analysisId: string | null,
  targets: string[]
): Promise<(string | null)[]> {
  const bases = await basesOf(analysisId)
  return Promise.all(targets.map((t) => resolveLink(analysisId, t, bases).catch(() => null)))
}

/**
 * Opens what a link points at with its default app (a folder in Explorer or Finder), or shows it in
 * its folder: with `reveal`, for a program or script, which would run, and when no app opens it.
 */
export async function openLink(
  analysisId: string | null,
  target: string,
  reveal = false
): Promise<void> {
  const p = await resolveLink(analysisId, target)
  if (!p) {
    const w = BrowserWindow.getFocusedWindow()
    const where = isAbsolute(pathOf(target) ?? '')
      ? t('It may have been moved or deleted.')
      : analysisId
        ? t("Looked in the analysis' workspace, its skill and its dump.")
        : t('Only a full path can be opened from here.')
    const opts = {
      type: 'warning' as const,
      message: t("Couldn't find {target}", { target }),
      detail: where
    }
    await (w ? dialog.showMessageBox(w, opts) : dialog.showMessageBox(opts))
    return
  }
  const isDir = (await fsp.stat(p)).isDirectory()
  if (reveal || (!isDir && RUNNABLE.has(extname(p).toLowerCase()))) {
    shell.showItemInFolder(p)
    return
  }
  if (await shell.openPath(p)) shell.showItemInFolder(p)
}
