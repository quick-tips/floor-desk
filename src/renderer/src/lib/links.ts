import { createContext, useEffect, useState } from "react";
import { api } from "./hooks";

/**
 * Where links and paths in Markdown are looked for and what opens them: inside an analysis, its
 * workspace, skill snapshot and dump, and its own report.md opens in the Report tab.
 */
export interface LinkScope {
  analysisId: string
  /** This analysis' report.md, shown in the app rather than in another app. */
  reportPath?: string
  showReport?: () => void
}

export const LinkScopeContext = createContext<LinkScope | null>(null)

/** A web page or an e-mail address, which the system's browser or mail app opens. */
export const isWebLink = (href: string): boolean => /^(?:https?|mailto):/i.test(href)

const ABSOLUTE = /^(?:file:\/\/|[A-Za-z]:[\\/]|\\\\[^\\\s]|\/[A-Za-z]\/|~[\\/])/
const FILE_NAME =
  /^(?:\.{1,2}[\\/])?[^\s.\\/*?<>|"][^\s*?<>|"]*\.(?:md|txt|log|jsonl?|csv|tsv|py|sh|ya?ml|xml|ini|conf|cfg|html?|pdf|png|jpe?g|gif|bmp|webp|mp4|mov|avi|mkv|gz|tgz|zip|7z|tar|db|sqlite|bin|dat)$/i

/**
 * A code span that names a file or folder: an absolute path or file:// URL, or a file name with
 * the folders it is in or without them (report.md, scripts/report.py, nav_client.log:120).
 */
export function looksLikePath(text: string): boolean {
  const t = text.trim()
  if (t.length < 3 || t.length > 500 || t.includes('\n')) return false
  return ABSOLUTE.test(t) || FILE_NAME.test(t.replace(/:\d+(?::\d+)?$/, ''))
}

/** Results kept: found for good, not found for a few seconds (the agent may write it next). */
const NOT_FOUND_TTL = 10_000
const cache = new Map<string, { path: string | null; at: number }>()
const inflight = new Map<string, Promise<string | null>>()
let batch: Map<string, { analysisId: string | null; target: string }> | null = null
let batchDone: Promise<Map<string, string | null>> | null = null

const keyOf = (analysisId: string | null, target: string): string =>
  `${analysisId ?? ''}\u0000${target}`

/** What's known of a link without asking: its path, null when not found, undefined when unknown. */
export function cachedLink(analysisId: string | null, target: string): string | null | undefined {
  const hit = cache.get(keyOf(analysisId, target))
  if (!hit || (hit.path === null && Date.now() - hit.at > NOT_FOUND_TTL)) return undefined
  return hit.path
}

/** Where a link is on this computer; links asked for together go to the main process in one call. */
export function resolveLink(analysisId: string | null, target: string): Promise<string | null> {
  const known = cachedLink(analysisId, target)
  if (known !== undefined) return Promise.resolve(known)
  const key = keyOf(analysisId, target)
  const pending = inflight.get(key)
  if (pending) return pending
  if (!batch) {
    const b = new Map<string, { analysisId: string | null; target: string }>()
    batch = b
    batchDone = new Promise((r) => setTimeout(r, 0)).then(() => flush(b))
  }
  batch.set(key, { analysisId, target })
  const p = batchDone!.then((found) => found.get(key) ?? null)
  inflight.set(key, p)
  return p
}

async function flush(
  b: Map<string, { analysisId: string | null; target: string }>
): Promise<Map<string, string | null>> {
  batch = null
  const byAnalysis = new Map<string | null, string[]>()
  for (const { analysisId, target } of b.values())
    byAnalysis.set(analysisId, [...(byAnalysis.get(analysisId) ?? []), target])
  const found = new Map<string, string | null>()
  await Promise.all(
    [...byAnalysis].map(async ([analysisId, targets]) => {
      const paths = await api.resolveLinks(analysisId, targets).catch(() => [])
      targets.forEach((t, i) => {
        const key = keyOf(analysisId, t)
        const path = paths[i] ?? null
        cache.set(key, { path, at: Date.now() })
        inflight.delete(key)
        found.set(key, path)
      })
    })
  )
  return found
}

/** The path a code span names, once it is found on this computer (null until then, or not found). */
export function useLinkPath(
  scope: LinkScope | null,
  target: string,
  enabled: boolean
): string | null {
  const analysisId = scope?.analysisId ?? null
  const [path, setPath] = useState(() =>
    enabled ? (cachedLink(analysisId, target) ?? null) : null
  )
  useEffect(() => {
    if (!enabled) return
    let alive = true
    void resolveLink(analysisId, target).then((p) => {
      if (alive) setPath(p)
    })
    return () => {
      alive = false
    }
  }, [analysisId, target, enabled])
  return enabled ? path : null
}

const samePath = (a: string, b: string): boolean =>
  a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase()

/**
 * Opens a link: a web page in the browser; a file or folder with its default app, or in its folder
 * with `reveal` (Shift+click); this analysis' report.md in the Report tab.
 */
export async function openLink(
  scope: LinkScope | null,
  target: string,
  reveal: boolean
): Promise<void> {
  if (isWebLink(target)) {
    window.open(target)
    return
  }
  const analysisId = scope?.analysisId ?? null
  const path = await resolveLink(analysisId, target)
  if (
    path &&
    !reveal &&
    scope?.showReport &&
    scope.reportPath &&
    samePath(path, scope.reportPath)
  ) {
    scope.showReport()
    return
  }
  await api.openLink(analysisId, path ?? target, reveal)
}
