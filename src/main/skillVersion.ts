import YAML from "yaml";

/** Opening `---`, the YAML, closing `---` (groups 1-3), as at the top of SKILL.md. */
const FRONTMATTER_RE = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---\s*(?:\r?\n|$))/

export function parseFrontmatter(text: string): Record<string, unknown> | null {
  const m = FRONTMATTER_RE.exec(text)
  if (!m) return null
  try {
    const v = YAML.parse(m[2])
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * `metadata.version` (the Agent Skills spec's place for extra fields), or a top-level `version`.
 * A number is kept as YAML read it, so quote versions like "1.10".
 */
export function frontmatterVersion(fm: Record<string, unknown> | null): string {
  const meta = fm?.metadata
  const v = meta && typeof meta === 'object' ? (meta as Record<string, unknown>).version : undefined
  const raw = v ?? fm?.version
  return typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : ''
}

export const versionOfText = (text: string): string => frontmatterVersion(parseFrontmatter(text))

/** Raise the last number: 1.0.3 -> 1.0.4, 1.9 -> 1.10, 2.0.0-rc1 -> 2.0.0-rc2; none yet -> 1.0.0. */
export function nextVersion(v: string): string {
  if (!v) return '1.0.0'
  const m = /^(.*?)(\d+)(\D*)$/.exec(v)
  return m ? `${m[1]}${Number(m[2]) + 1}${m[3]}` : `${v}.1`
}

/** Compares the numbers in two versions in order (1.10 > 1.9; a missing number counts as 0). */
function compareVersions(a: string, b: string): number {
  const x = (a.match(/\d+/g) ?? []).map(Number)
  const y = (b.match(/\d+/g) ?? []).map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return Math.sign(d)
  }
  return 0
}

/**
 * SKILL.md text with its version set to `version`, everything else in the frontmatter kept as
 * written (comments, quoting, line endings); null when the frontmatter cannot be read.
 */
export function withVersion(text: string, version: string): string | null {
  const m = FRONTMATTER_RE.exec(text)
  if (!m) return null
  const doc = YAML.parseDocument(m[2])
  if (doc.errors.length || !YAML.isMap(doc.contents)) return null
  const path =
    !doc.hasIn(['metadata', 'version']) && doc.has('version')
      ? ['version']
      : ['metadata', 'version']
  const existing = doc.getIn(path, true)
  // change the existing value in place to keep a comment on its line
  const node = YAML.isScalar(existing) ? existing : new YAML.Scalar(version)
  node.value = version
  node.type = 'QUOTE_DOUBLE' // unquoted, 1.10 would read back as the number 1.1
  try {
    if (node !== existing) doc.setIn(path, node)
  } catch {
    return null // e.g. `metadata:` holds a string, not a map
  }
  let fm = doc.toString({ lineWidth: 0 }).replace(/\n$/, '')
  if (m[2].includes('\r\n')) fm = fm.replace(/\n/g, '\r\n')
  return m[1] + fm + m[3] + text.slice(m[0].length)
}

/** SKILL.md text with its `name: <from>` made `to`; unchanged when it goes by another name. */
export function renamedSkillMd(text: string, from: string, to: string): string {
  const m = FRONTMATTER_RE.exec(text)
  if (!m) return text
  const fm = m[2].replace(new RegExp(`^(name:[ \\t]*)${from}([ \\t]*\\r?)$`, 'm'), `$1${to}$2`)
  return m[1] + fm + m[3] + text.slice(m[0].length)
}

/**
 * The SKILL.md text to write when `next` replaces `previous` (the copy on disk). A version the
 * user raised by hand is kept; otherwise the version becomes one past the one on disk. Going from
 * the disk's version rather than the edited text's means an editor that was opened before another
 * save bumped the version cannot move it back.
 */
export function bumpedSkillMd(next: string, previous: string): string {
  const before = versionOfText(previous)
  const typed = versionOfText(next)
  if (typed && compareVersions(typed, before) > 0) return next
  return withVersion(next, nextVersion(before)) ?? next
}
