import { execFile, spawn } from 'child_process'
import { promises as fsp } from 'fs'
import { homedir, tmpdir } from 'os'
import { basename, join, relative, sep } from 'path'
import YAML from 'yaml'
import type {
  ClaudeSkillCandidate,
  SkillFile,
  SkillFileContent,
  SkillScript,
  SkillScriptRun,
  SkillSummary
} from '../shared/types'
import { broadcast, exists, paths, safeJoin, slugify } from './util'

const MAX_EDIT_BYTES = 5 * 1024 * 1024
const SKIP_DIRS = new Set(['__pycache__', '.git', 'node_modules', '.venv'])

export const claudeSkillsDir = (): string => join(homedir(), '.claude', 'skills')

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

function skillDir(id: string): string {
  if (!id || id !== basename(id) || id.startsWith('.')) throw new Error(`Invalid skill id: ${id}`)
  return join(paths.skills, id)
}

export function parseFrontmatter(text: string): Record<string, unknown> | null {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\s*(\r?\n|$)/.exec(text)
  if (!m) return null
  try {
    const v = YAML.parse(m[1])
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function readSkillHeader(
  dir: string
): Promise<{ name: string; description: string; warnings: string[] } | null> {
  const md = join(dir, 'SKILL.md')
  if (!(await exists(md))) return null
  const text = await fsp.readFile(md, 'utf8')
  const fm = parseFrontmatter(text)
  const warnings: string[] = []
  const name = typeof fm?.name === 'string' ? fm.name : ''
  const description = typeof fm?.description === 'string' ? fm.description : ''
  if (!fm) warnings.push('SKILL.md has no valid YAML frontmatter (--- name / description ---).')
  if (fm && !name) warnings.push('Frontmatter is missing "name".')
  if (fm && !description)
    warnings.push(
      'Frontmatter is missing "description" - Claude uses it to decide when to load the skill.'
    )
  if (name && name !== basename(dir))
    warnings.push(`Frontmatter name "${name}" differs from the folder name "${basename(dir)}".`)
  return { name: name || basename(dir), description, warnings }
}

async function walk(root: string, dir = root, out: SkillFile[] = []): Promise<SkillFile[]> {
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    if (e.isDirectory() && SKIP_DIRS.has(e.name)) continue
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

export async function listSkills(): Promise<SkillSummary[]> {
  await fsp.mkdir(paths.skills, { recursive: true })
  const entries = await fsp.readdir(paths.skills, { withFileTypes: true })
  const out: SkillSummary[] = []
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue
    const dir = join(paths.skills, e.name)
    const header = await readSkillHeader(dir)
    const files = await walk(dir)
    out.push({
      id: e.name,
      name: header?.name ?? e.name,
      description: header?.description ?? '',
      path: dir,
      fileCount: files.filter((f) => !f.isDir).length,
      warnings: header ? header.warnings : ['Folder has no SKILL.md.']
    })
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
}

export async function skillExists(id: string): Promise<boolean> {
  return exists(join(skillDir(id), 'SKILL.md'))
}

export async function listSkillFiles(id: string): Promise<SkillFile[]> {
  const files = await walk(skillDir(id))
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

export async function readSkillFile(id: string, rel: string): Promise<SkillFileContent> {
  const p = safeJoin(skillDir(id), rel)
  const st = await fsp.stat(p)
  if (st.size > MAX_EDIT_BYTES) return { content: '', binary: false, tooLarge: true, size: st.size }
  const buf = await fsp.readFile(p)
  const binary = buf.subarray(0, 8192).includes(0)
  return { content: binary ? '' : buf.toString('utf8'), binary, tooLarge: false, size: st.size }
}

export async function writeSkillFile(id: string, rel: string, content: string): Promise<void> {
  const p = safeJoin(skillDir(id), rel)
  await fsp.writeFile(p, content, 'utf8')
  broadcast('skills:changed')
}

export async function createSkillPath(id: string, rel: string, isDir: boolean): Promise<void> {
  const p = safeJoin(skillDir(id), rel)
  if (await exists(p)) throw new Error(`${rel} already exists`)
  if (isDir) await fsp.mkdir(p, { recursive: true })
  else {
    await fsp.mkdir(join(p, '..'), { recursive: true })
    await fsp.writeFile(p, '', 'utf8')
  }
  broadcast('skills:changed')
}

export async function renameSkillPath(id: string, from: string, to: string): Promise<void> {
  const base = skillDir(id)
  const src = safeJoin(base, from)
  const dst = safeJoin(base, to)
  if (await exists(dst)) throw new Error(`${to} already exists`)
  await fsp.mkdir(join(dst, '..'), { recursive: true })
  await fsp.rename(src, dst)
  broadcast('skills:changed')
}

export async function deleteSkillPath(id: string, rel: string): Promise<void> {
  const base = skillDir(id)
  const p = safeJoin(base, rel)
  if (p === base) throw new Error('Use "Delete skill" to remove the whole skill')
  await fsp.rm(p, { recursive: true, force: true })
  broadcast('skills:changed')
}

const SKILL_TEMPLATE = (id: string, description: string): string => `---
name: ${id}
description: ${description || 'Describe WHEN Claude should use this skill: which robots, log folders, fault codes or questions it covers.'}
---

# ${id}

## When to use

Describe the robot type / log layout this skill applies to.

## Workflow

1. Find the fault(s): which logs to open first and what to search for.
2. Pick the primary fault and the time window around it.
3. Follow the playbook for that fault family (below).
4. Write the conclusion: timeline, root cause with confidence, evidence (file + time), ruled-out causes, on-site checks.

## Playbooks

### <fault family>

- Mechanism:
- Evidence to collect:
- Typical root causes:

## Pitfalls

- Known noisy messages that do not matter:
`

export async function createSkill(rawId: string, description: string): Promise<SkillSummary> {
  const id = slugify(rawId)
  if (!id) throw new Error('Skill name is empty')
  const dir = skillDir(id)
  if (await exists(dir)) throw new Error(`A skill named "${id}" already exists`)
  await fsp.mkdir(join(dir, 'references'), { recursive: true })
  await fsp.mkdir(join(dir, 'scripts'), { recursive: true })
  await fsp.writeFile(
    join(dir, 'SKILL.md'),
    SKILL_TEMPLATE(id, description.replace(/\r?\n/g, ' ')),
    'utf8'
  )
  broadcast('skills:changed')
  return (await listSkills()).find((s) => s.id === id)!
}

export async function duplicateSkill(id: string, rawNewId: string): Promise<SkillSummary> {
  const newId = slugify(rawNewId)
  if (!newId) throw new Error('New name is empty')
  const src = skillDir(id)
  const dst = skillDir(newId)
  if (await exists(dst)) throw new Error(`A skill named "${newId}" already exists`)
  await fsp.cp(src, dst, { recursive: true })
  // Keep frontmatter name in sync with the new folder name.
  const md = join(dst, 'SKILL.md')
  if (await exists(md)) {
    const text = await fsp.readFile(md, 'utf8')
    await fsp.writeFile(
      md,
      text.replace(/^(\uFEFF?---\r?\n[\s\S]*?^name:\s*).*$/m, `$1${newId}`),
      'utf8'
    )
  }
  broadcast('skills:changed')
  return (await listSkills()).find((s) => s.id === newId)!
}

export async function deleteSkill(id: string): Promise<void> {
  await fsp.rm(skillDir(id), { recursive: true, force: true })
  broadcast('skills:changed')
}

/** Skills installed for Claude Code in ~/.claude/skills. */
export async function discoverClaudeSkills(): Promise<ClaudeSkillCandidate[]> {
  const root = claudeSkillsDir()
  if (!(await exists(root))) return []
  const out: ClaudeSkillCandidate[] = []
  for (const e of await fsp.readdir(root, { withFileTypes: true })) {
    const dir = join(root, e.name)
    // a skill installed as a link (Install to Claude Code) is a symlink entry, not a directory
    if (
      !e.isDirectory() &&
      !(e.isSymbolicLink() && (await fsp.stat(dir).catch(() => null))?.isDirectory())
    )
      continue
    const header = await readSkillHeader(dir)
    if (!header) continue
    out.push({
      id: e.name,
      path: dir,
      name: header.name,
      description: header.description,
      existsInLibrary: await exists(join(paths.skills, e.name))
    })
  }
  return out
}

export async function importSkill(
  srcPath: string,
  overwrite: boolean
): Promise<{ ok: boolean; exists?: boolean; id?: string; error?: string }> {
  if (!(await exists(join(srcPath, 'SKILL.md')))) {
    return { ok: false, error: 'That folder has no SKILL.md - pick the skill folder itself.' }
  }
  const id = basename(srcPath)
  const dst = skillDir(id)
  // The source may be a link to this very library folder (Install to Claude Code links it):
  // deleting dst first would delete the source too.
  if (await samePlace(srcPath, dst)) return { ok: true, id }
  if (await exists(dst)) {
    if (!overwrite) return { ok: false, exists: true, id }
    await fsp.rm(dst, { recursive: true, force: true })
  }
  await fsp.cp(srcPath, dst, {
    recursive: true,
    filter: (s) => !s.split(/[\\/]/).some((part) => SKIP_DIRS.has(part))
  })
  broadcast('skills:changed')
  return { ok: true, id }
}

export async function exportSkillTo(
  id: string,
  destParent: string,
  overwrite: boolean
): Promise<{ ok: boolean; exists?: boolean; path?: string }> {
  const dst = join(destParent, id)
  // Exporting onto the library folder itself, or onto a link to it, would delete the skill.
  if (await samePlace(dst, skillDir(id))) return { ok: true, path: dst }
  const link = await isLink(dst)
  if (link || (await exists(dst))) {
    if (!overwrite) return { ok: false, exists: true, path: dst }
    if (link)
      await fsp.unlink(dst) // remove the link only, never the folder it points to
    else await fsp.rm(dst, { recursive: true, force: true })
  }
  await fsp.mkdir(destParent, { recursive: true })
  await fsp.cp(skillDir(id), dst, {
    recursive: true,
    filter: (s) => !s.split(/[\\/]/).some((part) => SKIP_DIRS.has(part))
  })
  return { ok: true, path: dst }
}

/**
 * Put a link to the library skill into destParent (a directory junction on Windows, which needs no
 * admin rights; a symlink elsewhere), so the tool reading destParent always sees the library version
 * and edits from either side land in the same files. Used for ~/.claude/skills.
 */
export async function linkSkillInto(
  id: string,
  destParent: string,
  overwrite: boolean
): Promise<{ ok: boolean; exists?: boolean; path?: string }> {
  const src = skillDir(id)
  const dst = join(destParent, id)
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
 * Copy the selected skills into a workspace skills folder (<workspace>/.claude/skills for Claude Code,
 * <workspace>/.agents/skills for agy) so a headless run loads exactly these.
 */
export async function installSkillsInto(target: string, ids: string[]): Promise<string[]> {
  await fsp.mkdir(target, { recursive: true })
  const installed: string[] = []
  for (const id of ids) {
    if (!(await skillExists(id))) continue
    await fsp.cp(skillDir(id), join(target, id), {
      recursive: true,
      filter: (s) => !s.split(/[\\/]/).some((part) => SKIP_DIRS.has(part))
    })
    installed.push(id)
  }
  return installed
}

// ---------------------------------------------------------------- scripts

const SCRIPT_RE = /^scripts\/[^/]+\.py$/
const MAX_OUTPUT = 2 * 1024 * 1024
const RUN_TIMEOUT_MS = 10 * 60e3

/** The module docstring: the first triple-quoted string before any code. */
function moduleDocstring(src: string): string {
  const m = /^(?:[ \t]*(?:#[^\n]*)?\r?\n)*[ \t]*[rRuU]?("""|''')([\s\S]*?)\1/.exec(src)
  return m ? m[2] : ''
}

/** Uncommitted changes under the skill folder when the library (or a parent) is a git repo. */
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
    if (entry.length < 4) continue
    const code = entry.slice(0, 2)
    let p = entry.slice(3)
    if (prefix && p.startsWith(prefix + '/')) p = p.slice(prefix.length + 1)
    out.set(p, code === '??' || code.includes('A') ? 'new' : 'modified')
  }
  return out
}

export async function listSkillScripts(id: string): Promise<SkillScript[]> {
  const dir = skillDir(id)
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
export async function runSkillScript(
  id: string,
  rel: string,
  args: string[]
): Promise<SkillScriptRun> {
  if (!SCRIPT_RE.test(rel)) throw new Error(`Not a script of this skill: ${rel}`)
  const script = safeJoin(skillDir(id), rel)
  if (!(await exists(script))) throw new Error(`${rel} does not exist`)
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

/** On the very first launch, import the skills Claude Code already has (the user's existing log skill). */
export async function firstRunImport(): Promise<string[]> {
  if (await exists(paths.skills)) return []
  await fsp.mkdir(paths.skills, { recursive: true })
  const imported: string[] = []
  for (const c of await discoverClaudeSkills()) {
    const r = await importSkill(c.path, false)
    if (r.ok && r.id) imported.push(r.id)
  }
  return imported
}
