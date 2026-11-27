import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Copy,
  Download,
  Eye,
  File,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  Import,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload
} from 'lucide-react'
import type {
  ClaudeSkillCandidate,
  SkillFile,
  SkillFileContent,
  SkillSummary
} from '../../../shared/types'
import { CodeEditor } from '../components/CodeEditor'
import { Markdown } from '../components/Markdown'
import { SkillScripts } from '../components/SkillScripts'
import { Badge, Button, Empty, Field, Modal } from '../components/ui'
import { cx, inputCls } from '../lib/cls'
import { usePrompt } from '../lib/prompt'
import { api, useRobotTypes, useSkills } from '../lib/hooks'
import { formatBytes } from '../lib/format'
import { useNav } from '../lib/nav'

export default function SkillsPage({ skillId }: { skillId?: string }): React.JSX.Element {
  const [skills] = useSkills()
  const [types] = useRobotTypes()
  const { go } = useNav()
  const [showImport, setShowImport] = useState(false)
  const [showNew, setShowNew] = useState(false)
  const [dirty, setDirty] = useState(false)
  const selected = skills.find((s) => s.id === skillId) ?? (skillId ? undefined : skills[0])

  const pick = async (id: string): Promise<void> => {
    if (dirty && !(await api.confirm('Discard unsaved changes?', undefined, 'Discard'))) return
    setDirty(false)
    go({ page: 'skills', skillId: id })
  }

  return (
    <div className="flex h-full">
      <section className="flex w-72 shrink-0 flex-col border-r border-gray-200">
        <header className="space-y-2 border-b border-gray-200 p-3">
          <h1 className="text-lg font-semibold">Skills</h1>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={13} />}
              onClick={() => setShowNew(true)}
            >
              New
            </Button>
            <Button size="sm" icon={<Import size={13} />} onClick={() => setShowImport(true)}>
              Import
            </Button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {skills.length === 0 && (
            <p className="p-4 text-sm text-gray-500">
              No skills yet. Create one, or import from Claude Code.
            </p>
          )}
          {skills.map((s) => {
            const usedBy = types.filter((t) => t.skills.includes(s.id))
            return (
              <button
                key={s.id}
                onClick={() => pick(s.id)}
                className={cx(
                  'block w-full border-b border-gray-200 px-3 py-2.5 text-left',
                  selected?.id === s.id ? 'bg-brand-50' : 'hover:bg-gray-100'
                )}
              >
                <div className="flex items-center gap-1.5 text-sm text-gray-800">
                  <Sparkles size={13} className="shrink-0 text-brand-600" />
                  <span className="truncate">{s.id}</span>
                  {s.warnings.length > 0 && (
                    <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                  )}
                </div>
                <div className="mt-0.5 line-clamp-2 text-xs text-gray-500">
                  {s.description || 'No description'}
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {usedBy.map((t) => (
                    <Badge key={t.id} color={t.color}>
                      {t.name}
                    </Badge>
                  ))}
                  {usedBy.length === 0 && (
                    <span className="text-[11px] text-gray-400">not assigned to a robot type</span>
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </section>
      <section className="min-w-0 flex-1">
        {selected ? (
          <SkillEditor key={selected.id} skill={selected} onDirtyChange={setDirty} />
        ) : (
          <Empty icon={<Sparkles size={40} />} title="No skill selected">
            Skills are folders with a SKILL.md (instructions + when to use them) plus optional
            scripts and reference docs. The agent gets the skills assigned to the dump&apos;s robot
            type.
          </Empty>
        )}
      </section>
      {showImport && (
        <ImportSkillsModal
          onClose={() => setShowImport(false)}
          onImported={(id) => go({ page: 'skills', skillId: id })}
        />
      )}
      {showNew && (
        <NewSkillModal
          onClose={() => setShowNew(false)}
          onCreated={(id) => {
            setShowNew(false)
            go({ page: 'skills', skillId: id })
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------- editor

function SkillEditor({
  skill,
  onDirtyChange
}: {
  skill: SkillSummary
  onDirtyChange: (d: boolean) => void
}): React.JSX.Element {
  const prompt = usePrompt()
  const { go } = useNav()
  const [types] = useRobotTypes()
  const [files, setFiles] = useState<SkillFile[]>([])
  const [openPath, setOpenPath] = useState('SKILL.md')
  const [content, setContent] = useState('')
  const [original, setOriginal] = useState('')
  const [info, setInfo] = useState<{ binary: boolean; tooLarge: boolean; size: number } | null>(
    null
  )
  const [preview, setPreview] = useState(false)
  const [status, setStatus] = useState('')
  const [view, setView] = useState<'file' | 'scripts'>('file')
  const dirty = content !== original

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])

  const loadFiles = useCallback(() => {
    void api.listSkillFiles(skill.id).then(setFiles)
  }, [skill.id])
  useEffect(() => {
    loadFiles()
    return api.on('skills:changed', loadFiles)
  }, [loadFiles])

  const showFile = useCallback((rel: string, r: SkillFileContent | null) => {
    setOpenPath(rel)
    setContent(r?.content ?? '')
    setOriginal(r?.content ?? '')
    setInfo(r ? { binary: r.binary, tooLarge: r.tooLarge, size: r.size } : null)
    setPreview(false)
  }, [])
  const openFile = useCallback(
    async (rel: string) => showFile(rel, await api.readSkillFile(skill.id, rel).catch(() => null)),
    [skill.id, showFile]
  )
  // open SKILL.md when the skill is shown
  useEffect(() => {
    let alive = true
    void api
      .readSkillFile(skill.id, 'SKILL.md')
      .catch(() => null)
      .then((r) => alive && showFile('SKILL.md', r))
    return () => {
      alive = false
    }
  }, [skill.id, showFile])

  const save = useCallback(async () => {
    if (!dirty || info?.binary || info?.tooLarge) return
    await api.writeSkillFile(skill.id, openPath, content)
    setOriginal(content)
    setStatus(`Saved ${openPath}`)
    setTimeout(() => setStatus(''), 2500)
  }, [dirty, info, skill.id, openPath, content])

  const switchTo = async (rel: string): Promise<void> => {
    setView('file')
    if (rel === openPath) return
    if (
      dirty &&
      !(await api.confirm(`Discard unsaved changes to ${openPath}?`, undefined, 'Discard'))
    )
      return
    await openFile(rel)
  }
  const hasScripts = files.some((f) => !f.isDir && /^scripts\/[^/]+\.py$/.test(f.path))

  const folderOfOpen = openPath.includes('/')
    ? openPath.slice(0, openPath.lastIndexOf('/') + 1)
    : ''
  const usedBy = types.filter((t) => t.skills.includes(skill.id))
  const isMd = /\.md$/i.test(openPath)

  const tree = useMemo(() => files, [files])

  return (
    <div
      className="flex h-full flex-col"
      onKeyDownCapture={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault()
          void save()
        }
      }}
    >
      <header className="border-b border-gray-200 px-5 py-3">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Sparkles size={16} className="text-brand-600" />
              {skill.id}
            </h2>
            <p className="mt-0.5 line-clamp-2 text-xs text-gray-600">{skill.description}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs text-gray-500">
              Used by:
              {usedBy.length ? (
                usedBy.map((t) => (
                  <button key={t.id} onClick={() => go({ page: 'robots', typeId: t.id })}>
                    <Badge color={t.color}>{t.name}</Badge>
                  </button>
                ))
              ) : (
                <button
                  className="text-brand-600 hover:underline"
                  onClick={() => go({ page: 'robots' })}
                >
                  assign to a robot type
                </button>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
            <Button
              size="sm"
              icon={<Upload size={13} />}
              title="Link this skill into ~/.claude/skills (a folder link, not a copy), so Claude Code in the terminal always uses this library version"
              onClick={async () => {
                let r = await api.installSkillToClaude(skill.id, false)
                if (!r.ok && r.exists) {
                  if (
                    !(await api.confirm(
                      `Replace ${r.path}?`,
                      'The folder in ~/.claude/skills is replaced by a link to this library version. Edits from Claude Code then change the library copy.',
                      'Replace'
                    ))
                  )
                    return
                  r = await api.installSkillToClaude(skill.id, true)
                }
                if (r.ok) setStatus(`Linked ${r.path} to the library`)
              }}
            >
              Install to Claude Code
            </Button>
            <Button
              size="sm"
              icon={<Download size={13} />}
              onClick={async () => {
                const p = await api.exportSkill(skill.id)
                if (p) setStatus(`Exported to ${p}`)
              }}
            >
              Export
            </Button>
            <Button
              size="sm"
              icon={<Copy size={13} />}
              onClick={async () => {
                const n = await prompt('Duplicate skill', {
                  defaultValue: `${skill.id}-copy`,
                  label: 'New skill name',
                  okLabel: 'Duplicate'
                })
                if (!n) return
                try {
                  const s = await api.duplicateSkill(skill.id, n)
                  go({ page: 'skills', skillId: s.id })
                } catch (e) {
                  setStatus(e instanceof Error ? e.message : String(e))
                }
              }}
            >
              Duplicate
            </Button>
            <Button
              size="sm"
              icon={<FolderOpen size={13} />}
              onClick={() => api.revealSkill(skill.id)}
            >
              Folder
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 size={13} />}
              onClick={async () => {
                if (
                  await api.confirm(
                    `Delete skill "${skill.id}"?`,
                    'Its folder is deleted and it is removed from all robot types.',
                    'Delete'
                  )
                ) {
                  await api.deleteSkill(skill.id)
                  go({ page: 'skills' })
                }
              }}
            />
          </div>
        </div>
        {skill.warnings.length > 0 && (
          <div className="mt-2 space-y-0.5">
            {skill.warnings.map((w) => (
              <div key={w} className="flex items-center gap-1.5 text-xs text-amber-700">
                <AlertTriangle size={12} />
                {w}
              </div>
            ))}
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* file tree */}
        <div className="flex w-60 shrink-0 flex-col border-r border-gray-200 bg-gray-50">
          {hasScripts && (
            <div className="flex gap-1 border-b border-gray-200 p-1.5" role="tablist">
              {(['file', 'scripts'] as const).map((v) => (
                <button
                  key={v}
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  title={
                    v === 'scripts'
                      ? "What each script does and how to call it, --help, the skill's self-test"
                      : undefined
                  }
                  className={cx(
                    'flex-1 rounded px-2 py-1 text-xs font-medium',
                    view === v ? 'bg-brand-500 text-white' : 'text-gray-600 hover:bg-gray-100'
                  )}
                >
                  {v === 'file' ? 'Files' : 'Scripts'}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-1 border-b border-gray-200 px-2 py-1.5">
            <span className="flex-1 text-xs font-medium uppercase tracking-wide text-gray-500">
              Files
            </span>
            <IconBtn
              title="New file"
              onClick={async () => {
                const rel = await prompt('New file', {
                  defaultValue: `${folderOfOpen}`,
                  label: 'Path inside the skill (e.g. references/faults.md)',
                  okLabel: 'Create'
                })
                if (!rel || rel.endsWith('/')) return
                try {
                  await api.createSkillPath(skill.id, rel, false)
                  await switchTo(rel)
                } catch (e) {
                  setStatus(e instanceof Error ? e.message : String(e))
                }
              }}
            >
              <FilePlus size={14} />
            </IconBtn>
            <IconBtn
              title="New folder"
              onClick={async () => {
                const rel = await prompt('New folder', {
                  label: 'Folder path inside the skill',
                  okLabel: 'Create'
                })
                if (rel)
                  await api
                    .createSkillPath(skill.id, rel, true)
                    .catch((e) => setStatus(String(e.message ?? e)))
              }}
            >
              <FolderPlus size={14} />
            </IconBtn>
            <IconBtn
              title="Rename / move the open file"
              onClick={async () => {
                const to = await prompt(`Rename ${openPath}`, {
                  defaultValue: openPath,
                  label: 'New path',
                  okLabel: 'Rename'
                })
                if (!to || to === openPath) return
                if (dirty) await save()
                try {
                  await api.renameSkillPath(skill.id, openPath, to)
                  await openFile(to)
                } catch (e) {
                  setStatus(e instanceof Error ? e.message : String(e))
                }
              }}
            >
              <Pencil size={13} />
            </IconBtn>
            <IconBtn
              title="Delete the open file"
              onClick={async () => {
                if (openPath === 'SKILL.md') {
                  setStatus('SKILL.md is required - delete the whole skill instead.')
                  return
                }
                if (await api.confirm(`Delete ${openPath}?`, undefined, 'Delete')) {
                  await api.deleteSkillPath(skill.id, openPath)
                  await openFile('SKILL.md')
                }
              }}
            >
              <Trash2 size={13} />
            </IconBtn>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            {tree.map((f) => {
              const depth = f.path.split('/').length - 1
              const name = f.path.split('/').pop()
              return (
                <button
                  key={f.path}
                  disabled={f.isDir}
                  onClick={() => switchTo(f.path)}
                  className={cx(
                    'flex w-full items-center gap-1.5 py-1 pr-2 text-left text-[13px]',
                    f.isDir ? 'cursor-default text-gray-500' : 'text-gray-700 hover:bg-gray-100',
                    f.path === openPath && 'bg-brand-50 text-brand-700'
                  )}
                  style={{ paddingLeft: 8 + depth * 14 }}
                  title={f.isDir ? f.path : `${f.path} (${formatBytes(f.size)})`}
                >
                  {f.isDir ? (
                    <Folder size={13} className="shrink-0" />
                  ) : (
                    <File size={13} className="shrink-0 text-gray-500" />
                  )}
                  <span className="truncate">{name}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* scripts overview, or the editor */}
        {view === 'scripts' && hasScripts ? (
          <div className="min-w-0 flex-1">
            <SkillScripts
              skillId={skill.id}
              onOpen={(p) => void switchTo(p)}
              unsaved={dirty ? openPath : undefined}
            />
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-1.5">
              <span className="font-mono text-xs text-gray-700">{openPath}</span>
              {dirty && (
                <span className="h-2 w-2 rounded-full bg-amber-500" title="Unsaved changes" />
              )}
              <span className="flex-1 truncate text-xs text-green-600">{status}</span>
              {isMd && (
                <Button
                  size="sm"
                  variant={preview ? 'primary' : 'ghost'}
                  icon={<Eye size={13} />}
                  onClick={() => setPreview(!preview)}
                >
                  Preview
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                icon={<Save size={13} />}
                disabled={!dirty}
                onClick={save}
                title={api.platform === 'darwin' ? '⌘S' : 'Ctrl+S'}
              >
                Save
              </Button>
            </div>
            <div className="min-h-0 flex-1">
              {info?.binary ? (
                <Empty title="Binary file">
                  This file can&apos;t be edited here ({formatBytes(info.size)}).
                </Empty>
              ) : info?.tooLarge ? (
                <Empty title="File too large to edit here">
                  {formatBytes(info.size)} — open the skill folder to edit it.
                </Empty>
              ) : preview && isMd ? (
                <div className="h-full overflow-y-auto p-5">
                  <Markdown
                    text={content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\s*\r?\n/, '')}
                  />
                </div>
              ) : (
                <CodeEditor path={openPath} value={content} onChange={setContent} />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function IconBtn({
  title,
  onClick,
  children
}: {
  title: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      title={title}
      onClick={onClick}
      className="rounded p-1 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
    >
      {children}
    </button>
  )
}

// ---------------------------------------------------------------- modals

function NewSkillModal({
  onClose,
  onCreated
}: {
  onClose: () => void
  onCreated: (id: string) => void
}): React.JSX.Element {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState('')
  const create = async (): Promise<void> => {
    try {
      const s = await api.createSkill(name, description)
      onCreated(s.id)
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
          : String(e)
      )
    }
  }
  return (
    <Modal
      title="New skill"
      onClose={onClose}
      width="max-w-lg"
      footer={
        <>
          {error && <span className="mr-auto self-center text-sm text-red-600">{error}</span>}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!name.trim()} onClick={create}>
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name" hint="Becomes the folder name, e.g. geek-amr-log-diagnosis">
          <input
            className={inputCls}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>
        <Field
          label="Description"
          hint="Claude reads this to decide when to use the skill: name the robots, log layout and fault codes it covers."
        >
          <textarea
            className={cx(inputCls, 'h-24 resize-y')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}

function ImportSkillsModal({
  onClose,
  onImported
}: {
  onClose: () => void
  onImported: (id: string) => void
}): React.JSX.Element {
  const [candidates, setCandidates] = useState<ClaudeSkillCandidate[] | null>(null)
  const [msg, setMsg] = useState('')
  const load = useCallback(() => void api.discoverClaudeSkills().then(setCandidates), [])
  useEffect(load, [load])

  const doImport = async (path: string): Promise<void> => {
    let r = await api.importSkill(path, false)
    if (!r.ok && r.exists) {
      if (
        !(await api.confirm(
          `Replace the library's "${r.id}" with this copy?`,
          'Your edits to the library copy are lost.',
          'Replace'
        ))
      )
        return
      r = await api.importSkill(path, true)
    }
    if (r.ok && r.id) {
      setMsg(`Imported ${r.id}`)
      load()
      onImported(r.id)
    } else if (r.error) setMsg(r.error)
  }

  return (
    <Modal title="Import skills" onClose={onClose} width="max-w-2xl">
      <div className="space-y-4">
        <div>
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-600">
            From Claude Code (~/.claude/skills)
          </div>
          {candidates === null && <p className="text-sm text-gray-500">Looking…</p>}
          {candidates?.length === 0 && (
            <p className="text-sm text-gray-500">No skills found in ~/.claude/skills.</p>
          )}
          <div className="space-y-1.5">
            {candidates?.map((c) => (
              <div
                key={c.path}
                className="flex items-center gap-3 rounded-md border border-gray-200 p-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-gray-800">{c.id}</div>
                  <div className="line-clamp-1 text-xs text-gray-500">{c.description}</div>
                </div>
                <Button size="sm" onClick={() => doImport(c.path)}>
                  {c.existsInLibrary ? 'Re-import' : 'Import'}
                </Button>
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3 border-t border-gray-200 pt-4">
          <Button
            icon={<FolderOpen size={15} />}
            onClick={async () => {
              const p = await api.pickFolder('Choose a skill folder (the one containing SKILL.md)')
              if (p) await doImport(p)
            }}
          >
            Browse for a skill folder…
          </Button>
          <span className="text-sm text-green-600">{msg}</span>
        </div>
      </div>
    </Modal>
  )
}
