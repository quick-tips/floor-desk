import { execFile, spawn } from 'child_process'
import { createHash } from 'crypto'
import { app } from 'electron'
import { promises as fsp } from 'fs'
import { homedir, tmpdir } from 'os'
import { join, relative, sep } from 'path'
import {
  LEGACY_SKILL_ID,
  SKILL_ID,
  type SkillFile,
  type SkillFileContent,
  type SkillInfo,
  type SkillScript,
  type SkillScriptRun,
  type SkillVersion
} from '../shared/types'
import {
  bumpedSkillMd,
  frontmatterVersion,
  nextVersion,
  parseFrontmatter,
  versionOfText,
  withVersion
} from './skillVersion'
import { broadcast, exists, paths, readJson, safeJoin, writeJson } from './util'
import { t } from '../shared/i18n'

const MAX_EDIT_BYTES = 5 * 1024 * 1024
const SKIP_DIRS = new Set(['__pycache__', '.git', 'node_modules', '.venv'])

const claudeSkillsDir = (): string => join(homedir(), '.claude', 'skills')

/** Bundled skill committed with the app: repo root in dev, extraResources when packaged. */
const bundledSkillDir = (): string =>
  app.isPackaged
    ? join(process.resourcesPath, 'skills', SKILL_ID)
    : join(app.getAppPath(), 'skills', SKILL_ID)

/**
 * Active skill folder:
 * - In development: the repo's `skills/robot-log-diagnosis` directly, so edits stay in git.
 * - When packaged: a writable copy in `<userData>/skills/robot-log-diagnosis`, seeded (and kept
 *   up to date while unmodified) from the bundled `extraResources` copy.
 */
const skillDir = (): string => (app.isPackaged ? join(paths.skills, SKILL_ID) : bundledSkillDir())

const legacySkillDir = (): string => join(paths.skills, LEGACY_SKILL_ID)
const syncFile = (): string => join(paths.data, 'skill-sync.json')

/** True for a symlink or (on Windows) a directory junction. */
async function isLink(p: string): Promise<boolean> {
  try {
    return (await fsp.lstat(p)).isSymbolicLink()
  } catch {
    return false
  }
}

/** Do both paths lead to the same folder (following links)? Missing paths compare as written. */
async function samePlace(a: string, b: string): Promise<boolean> {
  const real = async (p: string): Promise<string> => {
    try {
      return await fsp.realpath(p)
    } catch {
      return p
    }
  }
  const [x, y] = [await real(a), await real(b)]
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y
}

async function readSkillHeader(dir: string): Promise<{
  name: string
  description: string
  version: string
  warnings: string[]
} | null> {
  const md = join(dir, 'SKILL.md')
  if (!(await exists(md))) return null
  const text = await fsp.readFile(md, 'utf8')
  const fm = parseFrontmatter(text)
  const warnings: string[] = []
  const name = typeof fm?.name === 'string' ? fm.name : ''
  const description = typeof fm?.description === 'string' ? fm.description : ''
  const version = frontmatterVersion(fm)
  if (!fm) warnings.push(t('SKILL.md has no valid YAML frontmatter (--- name / description ---).'))
  if (fm && !name) warnings.push(t('Frontmatter is missing "name".'))
  if (fm && !description)
    warnings.push(
      t('Frontmatter is missing "description" - agents use it to decide when to load the skill.')
    )
  if (fm && !version)
    warnings.push(
      t(
        'Frontmatter has no metadata.version - the next change saved here sets it to 1.0.0, so suggested skill updates can say which version they are for.'
      )
    )
  if (name && name !== SKILL_ID)
    warnings.push(
      t('Frontmatter name "{name}" differs from the folder name "{folder}".', {
        name,
        folder: SKILL_ID
      })
    )
  return { name: name || SKILL_ID, description, version, warnings }
}

/** Depth-first listing with SKILL.md first, then folders, then files alphabetically per folder. */
async function walk(root: string, dir = root, out: SkillFile[] = []): Promise<SkillFile[]> {
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  const visible = entries.filter((e) => !(e.isDirectory() && SKIP_DIRS.has(e.name)))
  visible.sort((a, b) => {
    const rank = (e: typeof a): number =>
      !e.isDirectory() && e.name === 'SKILL.md' ? 0 : e.isDirectory() ? 1 : 2
    return rank(a) - rank(b) || a.name.localeCompare(b.name)
  })
  for (const e of visible) {
    const full = join(dir, e.name)
    const rel = relative(root, full).split(sep).join('/')
    if (e.isDirectory()) {
      out.push({ path: rel, isDir: true, size: 0 })
      await walk(root, full, out)
    } else if (e.isFile()) {
      const st = await fsp.stat(full)
      out.push({ path: rel, isDir: false, size: st.size })
    }
  }
  return out
}

export async function getSkill(): Promise<SkillInfo | null> {
  const dir = skillDir()
  const st = await fsp.stat(dir).catch(() => null)
  if (!st?.isDirectory()) return null
  const header = await readSkillHeader(dir)
  return {
    id: SKILL_ID,
    name: header?.name ?? SKILL_ID,
    description: header?.description ?? '',
    version: header?.version ?? '',
    fingerprint: fingerprintOf(await dirHash(dir)),
    path: dir,
    warnings: header ? header.warnings : [t('Folder has no SKILL.md.')]
  }
}

async function skillExists(): Promise<boolean> {
  return exists(join(skillDir(), 'SKILL.md'))
}

const fingerprintOf = (hash: string | null): string => (hash ?? '').slice(0, 8)

/** Version and fingerprint of the skill folder `dir`, or null when it has no SKILL.md. */
export async function skillVersionOf(dir = skillDir()): Promise<SkillVersion | null> {
  const header = await readSkillHeader(dir)
  if (!header) return null
  return { version: header.version, fingerprint: fingerprintOf(await dirHash(dir)) }
}

export async function listSkillFiles(): Promise<SkillFile[]> {
  return walk(skillDir())
}

export async function readSkillFile(rel: string): Promise<SkillFileContent> {
  const p = safeJoin(skillDir(), rel)
  const st = await fsp.stat(p)
  if (st.size > MAX_EDIT_BYTES) return { content: '', binary: false, tooLarge: true, size: st.size }
  const buf = await fsp.readFile(p)
  const binary = buf.subarray(0, 8192).includes(0)
  return { content: binary ? '' : buf.toString('utf8'), binary, tooLarge: false, size: st.size }
}

/**
 * Raise the last number of SKILL.md's version on disk after another skill file changed, so each
 * changed skill an analysis can run with has its own version. Returns the version now in SKILL.md.
 */
async function bumpSkillVersion(): Promise<string> {
  const md = join(skillDir(), 'SKILL.md')
  const text = await fsp.readFile(md, 'utf8').catch(() => null)
  if (text === null) return ''
  const next = withVersion(text, nextVersion(versionOfText(text)))
  if (next === null) return versionOfText(text)
  await fsp.writeFile(md, next, 'utf8')
  return versionOfText(next)
}

/**
 * Save a file from the Skill page and bump the skill's version (for SKILL.md itself, in the text
 * being saved, unless the user raised the version by hand). Saving unchanged text changes nothing.
 * Returns the text written, which for SKILL.md carries the new version, and that version.
 */
export async function writeSkillFile(
  rel: string,
  content: string
): Promise<{ content: string; version: string }> {
  const base = skillDir()
  const p = safeJoin(base, rel)
  const previous = await fsp.readFile(p, 'utf8').catch(() => null)
  const isSkillMd = p === join(base, 'SKILL.md')
  if (previous === content) {
    return { content, version: (await skillVersionOf())?.version ?? '' }
  }
  const written = isSkillMd ? bumpedSkillMd(content, previous ?? '') : content
  await fsp.writeFile(p, written, 'utf8')
  const version = isSkillMd ? versionOfText(written) : await bumpSkillVersion()
  broadcast('skill:changed')
  return { content: written, version }
}

export async function createSkillPath(rel: string, isDir: boolean): Promise<void> {
  const p = safeJoin(skillDir(), rel)
  if (await exists(p)) throw new Error(t('{path} already exists', { path: rel }))
  if (isDir) await fsp.mkdir(p, { recursive: true })
  else {
    await fsp.mkdir(join(p, '..'), { recursive: true })
    await fsp.writeFile(p, '', 'utf8')
    await bumpSkillVersion() // an empty folder is not part of the fingerprint, a file is
  }
  broadcast('skill:changed')
}

export async function renameSkillPath(from: string, to: string): Promise<void> {
  const base = skillDir()
  const src = safeJoin(base, from)
  const dst = safeJoin(base, to)
  if (src === join(base, 'SKILL.md')) throw new Error(t('SKILL.md cannot be renamed.'))
  if (await exists(dst)) throw new Error(t('{path} already exists', { path: to }))
  await fsp.mkdir(join(dst, '..'), { recursive: true })
  await fsp.rename(src, dst)
  await bumpSkillVersion()
  broadcast('skill:changed')
}

export async function deleteSkillPath(rel: string): Promise<void> {
  const base = skillDir()
  const p = safeJoin(base, rel)
  if (p === base || p === join(base, 'SKILL.md')) {
    throw new Error(t('SKILL.md is required and cannot be deleted.'))
  }
  await fsp.rm(p, { recursive: true, force: true })
  await bumpSkillVersion()
  broadcast('skill:changed')
}

const STARTER_SKILL = `---
name: ${SKILL_ID}
description: Diagnose robot log dumps (nav_client/, nav_process/, mcu_logger/, camera_server_ipu/, fusion_server/, params-v9.json).
metadata:
  version: "0.1.0"
---

# Robot log diagnosis

## Workflow

1. Find the fault(s): which logs to open first and what to search for.
2. Pick the primary fault and the time window around it.
3. Follow the playbook for that fault family (in \`references/\`).
4. Write the conclusion: timeline, root cause with confidence, evidence (file + time), ruled-out causes, on-site checks.

## Playbooks

Add fault-family playbooks and sub-skills under \`references/\` (or subfolders inside this skill) and scripts under \`scripts/\`.
`

/** Rewrite frontmatter `name: quicktron-agv-log-diagnosis` to the current SKILL_ID after migrating/importing. */
async function syncLegacyFrontmatterName(dir: string): Promise<void> {
  const md = join(dir, 'SKILL.md')
  if (!(await exists(md))) return
  const text = await fsp.readFile(md, 'utf8')
  const m = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---\s*(?:\r?\n|$))/.exec(text)
  if (!m) return
  const nextFm = m[2].replace(
    new RegExp(`^(name:[ \\t]*)${LEGACY_SKILL_ID}([ \\t]*\\r?)$`, 'm'),
    `$1${SKILL_ID}$2`
  )
  if (nextFm !== m[2]) {
    await fsp.writeFile(md, m[1] + nextFm + m[3] + text.slice(m[0].length), 'utf8')
  }
}

/** Deterministic content hash of all non-skipped files under a skill folder. */
async function dirHash(dir: string): Promise<string | null> {
  if (!(await exists(dir))) return null
  const files = (await walk(dir))
    .filter((f) => !f.isDir)
    .sort((a, b) => a.path.localeCompare(b.path))
  const h = createHash('sha256')
  for (const f of files) {
    h.update(f.path)
    h.update('\0')
    h.update(await fsp.readFile(join(dir, f.path)))
    h.update('\0')
  }
  return h.digest('hex')
}

/** Replace the contents of `dst` with `src`, keeping `dst` itself in place (preserves links). */
async function replaceSkillContents(src: string, dst: string): Promise<void> {
  await fsp.mkdir(dst, { recursive: true })
  for (const e of await fsp.readdir(dst, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue
    await fsp.rm(join(dst, e.name), { recursive: true, force: true })
  }
  await fsp.cp(src, dst, {
    recursive: true,
    filter: (s) => !s.split(/[\\/]/).some((part) => SKIP_DIRS.has(part))
  })
}

export async function initSkill(): Promise<SkillInfo> {
  const dir = skillDir()
  const bundled = bundledSkillDir()
  if ((await exists(join(bundled, 'SKILL.md'))) && !(await samePlace(bundled, dir))) {
    await replaceSkillContents(bundled, dir)
    const bundledHash = await dirHash(bundled)
    if (bundledHash) await writeJson(syncFile(), { bundledHash })
  } else {
    await fsp.mkdir(join(dir, 'references'), { recursive: true })
    await fsp.mkdir(join(dir, 'scripts'), { recursive: true })
    const md = join(dir, 'SKILL.md')
    if (!(await exists(md))) await fsp.writeFile(md, STARTER_SKILL, 'utf8')
  }
  broadcast('skill:changed')
  return (await getSkill())!
}

export async function importSkill(
  srcPath: string,
  overwrite: boolean
): Promise<{ ok: boolean; exists?: boolean; error?: string }> {
  if (!(await exists(join(srcPath, 'SKILL.md')))) {
    return { ok: false, error: t('That folder has no SKILL.md - pick the skill folder itself.') }
  }
  const dst = skillDir()
  // The source may be a link to this very folder (Install to Claude Code links it):
  // deleting dst first would delete the source too.
  if (await samePlace(srcPath, dst)) return { ok: true }
  if (await exists(dst)) {
    if (!overwrite) return { ok: false, exists: true }
  }
  await replaceSkillContents(srcPath, dst)
  await syncLegacyFrontmatterName(dst)
  broadcast('skill:changed')
  return { ok: true }
}

export async function exportSkillTo(
  destParent: string,
  overwrite: boolean
): Promise<{ ok: boolean; exists?: boolean; path?: string }> {
  const src = skillDir()
  const dst = join(destParent, SKILL_ID)
  // Exporting onto the skill folder itself, or onto a link to it, would delete the skill.
  if (await samePlace(dst, src)) return { ok: true, path: dst }
  const link = await isLink(dst)
  if (link || (await exists(dst))) {
    if (!overwrite) return { ok: false, exists: true, path: dst }
    if (link)
      await fsp.unlink(dst) // remove the link only, never the folder it points to
    else await fsp.rm(dst, { recursive: true, force: true })
  }
  await fsp.mkdir(destParent, { recursive: true })
  await fsp.cp(src, dst, {
    recursive: true,
    filter: (s) => !s.split(/[\\/]/).some((part) => SKIP_DIRS.has(part))
  })
  return { ok: true, path: dst }
}

/**
 * Put a link to the skill into ~/.claude/skills (a directory junction on Windows, which needs no
 * admin rights; a symlink on macOS), so Claude Code always uses this copy and edits from either
 * side land in the same files.
 */
export async function linkSkillToClaude(
  overwrite: boolean
): Promise<{ ok: boolean; exists?: boolean; path?: string }> {
  const src = skillDir()
  const destParent = claudeSkillsDir()
  const dst = join(destParent, SKILL_ID)
  if (await samePlace(dst, src)) return { ok: true, path: dst } // already linked
  const link = await isLink(dst)
  if (link || (await exists(dst))) {
    if (!overwrite) return { ok: false, exists: true, path: dst }
    if (link) await fsp.unlink(dst)
    else await fsp.rm(dst, { recursive: true, force: true })
  }
  await fsp.mkdir(destParent, { recursive: true })
  await fsp.symlink(src, dst, process.platform === 'win32' ? 'junction' : 'dir')
  return { ok: true, path: dst }
}

/**
 * Copy the skill into a workspace skills folder (<workspace>/.claude/skills for Claude Code,
 * <workspace>/.agents/skills for agy) so each analysis runs on an isolated snapshot.
 * Returns the snapshot's version, or null when there is no skill to copy.
 */
export async function installSkillInto(target: string): Promise<SkillVersion | null> {
  if (!(await skillExists())) return null
  const dst = join(target, SKILL_ID)
  await fsp.mkdir(target, { recursive: true })
  await fsp.cp(skillDir(), dst, {
    recursive: true,
    filter: (s) => !s.split(/[\\/]/).some((part) => SKIP_DIRS.has(part))
  })
  return skillVersionOf(dst)
}

// ---------------------------------------------------------------- scripts

const SCRIPT_RE = /(?:^|\/)scripts\/.+\.py$/
const MAX_OUTPUT = 2 * 1024 * 1024
const RUN_TIMEOUT_MS = 10 * 60e3

/** The module docstring: the first triple-quoted string before any code. */
function moduleDocstring(src: string): string {
  const m = /^(?:[ \t]*(?:#[^\n]*)?\r?\n)*[ \t]*[rRuU]?("""|''')([\s\S]*?)\1/.exec(src)
  return m ? m[2] : ''
}

/** Uncommitted changes under the skill folder when it (or a parent) is a git repo. */
async function gitChanges(dir: string): Promise<Map<string, 'modified' | 'new'>> {
  const out = new Map<string, 'modified' | 'new'>()
  const git = (args: string[]): Promise<string> =>
    new Promise((resolve) =>
      execFile(
        'git',
        ['-C', dir, ...args],
        { windowsHide: true, maxBuffer: MAX_OUTPUT },
        (err, stdout) => resolve(err ? '' : stdout)
      )
    )
  const top = (await git(['rev-parse', '--show-toplevel'])).trim()
  if (!top) return out
  // porcelain paths are relative to the repository root, with forward slashes
  const prefix = relative(top, dir).split(sep).join('/')
  for (const entry of (await git(['status', '--porcelain=v1', '-z', '--', '.'])).split('\0')) {
    if (entry.length < 4 || entry[2] !== ' ') continue
    const code = entry.slice(0, 2)
    let p = entry.slice(3)
    if (prefix && p.startsWith(prefix + '/')) p = p.slice(prefix.length + 1)
    out.set(p, code === '??' || code.includes('A') ? 'new' : 'modified')
  }
  return out
}

export async function listSkillScripts(): Promise<SkillScript[]> {
  const dir = skillDir()
  const files = (await walk(dir)).filter((f) => !f.isDir && SCRIPT_RE.test(f.path))
  const git = await gitChanges(dir)
  const out: SkillScript[] = []
  for (const f of files) {
    const src = await fsp.readFile(join(dir, f.path), 'utf8').catch(() => '')
    const doc = moduleDocstring(src)
    const summary = (doc.trim().split(/\r?\n\s*\r?\n/)[0] ?? '').replace(/\s+/g, ' ').trim()
    const usage = doc
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^python3? -I\s/.test(l))
    out.push({
      path: f.path,
      summary,
      usage,
      lines: src ? src.split('\n').length : 0,
      module: !/__name__\s*==\s*["']__main__["']/.test(src),
      git: git.get(f.path)
    })
  }
  // commands first, then the shared modules
  return out.sort((a, b) => Number(a.module) - Number(b.module) || a.path.localeCompare(b.path))
}

/**
 * Run one of the skill's Python scripts the way the skill tells agents to: `python -I <script>`,
 * from a temp folder (never from inside a dump), with a time limit.
 */
export async function runSkillScript(rel: string, args: string[]): Promise<SkillScriptRun> {
  if (!SCRIPT_RE.test(rel)) throw new Error(`Not a script of this skill: ${rel}`)
  const script = safeJoin(skillDir(), rel)
  if (!(await exists(script))) throw new Error(t('{path} does not exist', { path: rel }))
  const python = process.platform === 'win32' ? 'python' : 'python3'
  const argv = ['-I', script, ...args.map(String)]
  const command = [python, ...argv].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')
  const started = Date.now()
  return new Promise((resolve) => {
    // keep raw bytes and decode once: a chunk boundary can split a multi-byte character
    const out: Buffer[] = []
    const err: Buffer[] = []
    const keep = (into: Buffer[]) => (b: Buffer) => {
      if (into.reduce((n, x) => n + x.length, 0) < MAX_OUTPUT) into.push(b)
    }
    let timedOut = false
    let finished = false
    const p = spawn(python, argv, { cwd: tmpdir(), windowsHide: true })
    const timer = setTimeout(() => {
      timedOut = true
      p.kill()
    }, RUN_TIMEOUT_MS)
    p.stdout.on('data', keep(out))
    p.stderr.on('data', keep(err))
    const done = (code: number | null, extra = ''): void => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      resolve({
        command,
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8') + extra,
        ms: Date.now() - started,
        timedOut
      })
    }
    p.on('error', (e) => done(null, `${e.message} (is Python 3 on PATH?)`))
    p.on('close', (code) => done(code))
  })
}

/**
 * On launch:
 * - In development, uses the repo's `skills/robot-log-diagnosis` directly (nothing to copy).
 * - In packaged builds, ensures `<userData>/skills/robot-log-diagnosis` is populated from the
 *   bundled `extraResources` skill (migrating a legacy `quicktron-agv-log-diagnosis` folder if
 *   present), and refreshes it on app updates while the user hasn't modified it locally.
 */
export async function prepareSkill(): Promise<boolean> {
  if (!app.isPackaged) return false
  const dst = skillDir()
  const bundled = bundledSkillDir()
  const hasBundled = await exists(join(bundled, 'SKILL.md'))
  const bundledHash = hasBundled ? await dirHash(bundled) : null

  if (!(await exists(dst))) {
    await fsp.mkdir(paths.skills, { recursive: true })
    const legacy = legacySkillDir()
    if (await exists(legacy)) {
      const oldClaude = join(claudeSkillsDir(), LEGACY_SKILL_ID)
      const claudeLinked = (await isLink(oldClaude)) && (await samePlace(oldClaude, legacy))
      await fsp.rename(legacy, dst)
      await syncLegacyFrontmatterName(dst)
      if (claudeLinked) {
        await fsp.unlink(oldClaude).catch(() => undefined)
        await linkSkillToClaude(false).catch(() => undefined)
      }
      return true
    }
    if (hasBundled) {
      await replaceSkillContents(bundled, dst)
      if (bundledHash) await writeJson(syncFile(), { bundledHash })
      return true
    }
    return false
  }

  if (hasBundled && bundledHash) {
    const sync = await readJson<{ bundledHash?: string } | null>(syncFile(), null)
    if (sync?.bundledHash && sync.bundledHash !== bundledHash) {
      if ((await dirHash(dst)) === sync.bundledHash) {
        await replaceSkillContents(bundled, dst)
        await writeJson(syncFile(), { bundledHash })
        return true
      }
    }
  }
  return false
}
