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
import { Badge, Button, Empty, Field, Modal, SegmentedControl } from '../components/ui'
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
    <div className="flex h-full bg-white">
      <section className="flex w-72 shrink-0 flex-col border-r border-black/[0.08] bg-canvas">
        <header className="app-drag space-y-2.5 border-b border-black/[0.07] bg-canvas/90 px-3.5 py-3 backdrop-blur-xl">
          <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-gray-900">Skills</h1>
          <div className="flex gap-1.5">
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
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {skills.length === 0 && (
            <p className="p-3 text-[13px] text-gray-500">
              No skills yet. Create one, or import from Claude Code.
            </p>
          )}
          {skills.map((s) => {
            const usedBy = types.filter((t) => t.skills.includes(s.id))
            const isSelected = selected?.id === s.id
            return (
              <button
                key={s.id}
                onClick={() => pick(s.id)}
                className={cx(
                  'block w-full rounded-[9px] px-3 py-2.5 text-left transition-colors',
                  isSelected
                    ? 'bg-brand-500/[0.12] shadow-[inset_0_0_0_0.5px_rgba(245,108,0,0.18)]'
                    : 'hover:bg-black/[0.045]'
                )}
              >
                <div className="flex items-center gap-1.5 text-[13px]">
                  <Sparkles size={13} className="shrink-0 text-brand-500" />
                  <span
                    className={cx(
                      'truncate',
                      isSelected ? 'font-semibold text-brand-900' : 'font-medium text-gray-900'
                    )}
                  >
                    {s.id}
                  </span>
                  {s.warnings.length > 0 && (
                    <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                  )}
                </div>
                <div className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-gray-500">
                  {s.description || 'No description'}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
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
      <section className="min-w-0 flex-1 bg-white">
        {selected ? (
          <SkillEditor key={selected.id} skill={selected} onDirtyChange={setDirty} />
        ) : (
          <Empty icon={<Sparkles size={30} strokeWidth={1.6} />} title="No skill selected">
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
      <header className="app-drag border-b border-black/[0.08] bg-white/90 px-5 py-3.5 backdrop-blur-xl">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-[-0.015em] text-gray-900">
              <Sparkles size={15} className="text-brand-500" />
              {skill.id}
            </h2>
            <p className="mt-0.5 line-clamp-2 text-[12px] text-gray-500">{skill.description}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-gray-500">
              Used by:
              {usedBy.length ? (
                usedBy.map((t) => (
                  <button key={t.id} onClick={() => go({ page: 'robots', typeId: t.id })}>
                    <Badge color={t.color}>{t.name}</Badge>
                  </button>
                ))
              ) : (
                <button
                  className="font-medium text-brand-600 hover:underline"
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
              icon={<Upload size={12} />}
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
              icon={<Download size={12} />}
              onClick={async () => {
                const p = await api.exportSkill(skill.id)
                if (p) setStatus(`Exported to ${p}`)
              }}
            >
              Export
            </Button>
            <Button
              size="sm"
              icon={<Copy size={12} />}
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
              icon={<FolderOpen size={12} />}
              onClick={() => api.revealSkill(skill.id)}
            >
              Folder
            </Button>
            <Button
              size="sm"
              variant="danger"
              icon={<Trash2 size={12} />}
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
              <div key={w} className="flex items-center gap-1.5 text-[12px] text-amber-700">
                <AlertTriangle size={12} />
                {w}
              </div>
            ))}
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {/* file tree */}
        <div className="flex w-60 shrink-0 flex-col border-r border-black/[0.08] bg-canvas/70">
          {hasScripts && (
            <div className="border-b border-black/[0.07] p-2">
              <SegmentedControl
                size="sm"
                className="w-full [&>button]:flex-1"
                value={view}
                onChange={setView}
                ariaLabel="Skill view"
                options={[
                  { value: 'file', label: 'Files' },
                  {
                    value: 'scripts',
                    label: 'Scripts',
                    title: "What each script does and how to call it, --help, the skill's self-test"
                  }
                ]}
              />
            </div>
          )}
          <div className="flex items-center gap-0.5 border-b border-black/[0.07] px-2.5 py-1.5">
            <span className="flex-1 text-[11px] font-semibold text-gray-500">Files</span>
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
              <FilePlus size={13} />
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
              <FolderPlus size={13} />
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
              <Pencil size={12} />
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
              <Trash2 size={12} />
            </IconBtn>
          </div>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
            {tree.map((f) => {
              const depth = f.path.split('/').length - 1
              const name = f.path.split('/').pop()
              const active = f.path === openPath && view === 'file'
              return (
                <button
                  key={f.path}
                  disabled={f.isDir}
                  onClick={() => switchTo(f.path)}
                  className={cx(
                    'flex w-full items-center gap-1.5 rounded-[6px] py-1 pr-2 text-left text-[12.5px] transition-colors',
                    f.isDir
                      ? 'cursor-default text-gray-500'
                      : 'text-gray-700 hover:bg-black/[0.045]',
                    active && 'bg-brand-500/[0.12] font-medium text-brand-700'
                  )}
                  style={{ paddingLeft: 8 + depth * 14 }}
                  title={f.isDir ? f.path : `${f.path} (${formatBytes(f.size)})`}
                >
                  {f.isDir ? (
                    <Folder size={13} className="shrink-0 text-gray-400" />
                  ) : (
                    <File
                      size={13}
                      className={cx('shrink-0', active ? 'text-brand-500' : 'text-gray-400')}
                    />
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
            <div className="flex items-center gap-2 border-b border-black/[0.07] bg-[#fafafa] px-3.5 py-1.5">
              <span className="font-mono text-[12px] font-medium text-gray-700">{openPath}</span>
              {dirty && (
                <span className="h-2 w-2 rounded-full bg-brand-500" title="Unsaved changes" />
              )}
              <span className="flex-1 truncate text-[12px] text-emerald-600">{status}</span>
              {isMd && (
                <Button
                  size="sm"
                  variant={preview ? 'primary' : 'ghost'}
                  icon={<Eye size={12} />}
                  onClick={() => setPreview(!preview)}
                >
                  Preview
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                icon={<Save size={12} />}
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
                <div className="h-full overflow-y-auto p-6">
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
      className="rounded-[6px] p-1 text-gray-500 transition-colors hover:bg-black/[0.06] hover:text-gray-900"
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
          {error && <span className="mr-auto self-center text-[12.5px] text-red-600">{error}</span>}
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!name.trim()} onClick={create}>
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-3.5">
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
          <div className="mb-2 text-[12px] font-semibold text-gray-700">
            From Claude Code (~/.claude/skills)
          </div>
          {candidates === null && <p className="text-[13px] text-gray-500">Looking…</p>}
          {candidates?.length === 0 && (
            <p className="text-[13px] text-gray-500">No skills found in ~/.claude/skills.</p>
          )}
          <div className="space-y-1.5">
            {candidates?.map((c) => (
              <div
                key={c.path}
                className="flex items-center gap-3 rounded-[9px] border border-black/[0.08] bg-canvas/55 p-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-gray-900">{c.id}</div>
                  <div className="line-clamp-1 text-[12px] text-gray-500">{c.description}</div>
                </div>
                <Button size="sm" onClick={() => doImport(c.path)}>
                  {c.existsInLibrary ? 'Re-import' : 'Import'}
                </Button>
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3 border-t border-black/[0.07] pt-4">
          <Button
            icon={<FolderOpen size={14} />}
            onClick={async () => {
              const p = await api.pickFolder('Choose a skill folder (the one containing SKILL.md)')
              if (p) await doImport(p)
            }}
          >
            Browse for a skill folder…
          </Button>
          <span className="text-[12.5px] text-emerald-600">{msg}</span>
        </div>
      </div>
    </Modal>
  )
}
