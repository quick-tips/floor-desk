import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ChevronRight,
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
import {
  SKILL_ID,
  type SkillFile,
  type SkillFileContent,
  type SkillInfo,
  skillVersionLabel
} from '../../../shared/types'
import { CodeEditor } from '../components/CodeEditor'
import { Markdown } from '../components/Markdown'
import { usePaneWidth } from '../components/PaneResizer'
import { SkillScripts } from '../components/SkillScripts'
import { SkillSuggestions } from '../components/SkillSuggestions'
import { Button, Empty, SegmentedControl } from '../components/ui'
import { cx } from '../lib/cls'
import { usePrompt } from '../lib/prompt'
import { api, useSkill, useSkillSuggestions } from '../lib/hooks'
import { formatBytes, ipcError } from '../lib/format'
import { t, tj } from '../lib/i18n'

const SCRIPT_RE = /(?:^|\/)scripts\/.+\.py$/

function ancestorDirs(rel: string): string[] {
  const parts = rel.split('/')
  const dirs: string[] = []
  for (let i = 1; i < parts.length; i++) dirs.push(parts.slice(0, i).join('/'))
  return dirs
}

export default function SkillPage(): React.JSX.Element {
  const [skill, , loaded] = useSkill()
  if (!loaded) return <div className="h-full bg-white" />
  if (!skill) return <SkillMissing />
  return <SkillEditor skill={skill} />
}

function SkillMissing(): React.JSX.Element {
  const [error, setError] = useState('')

  const doImport = async (src: string): Promise<void> => {
    setError('')
    const r = await api.importSkill(src, false)
    if (!r.ok && r.error) setError(r.error)
  }

  return (
    <div className="flex h-full flex-col bg-white">
      <Empty
        icon={<Sparkles size={30} strokeWidth={1.6} />}
        title={t('Diagnosis skill ({id}) not found', { id: SKILL_ID })}
      >
        <p>
          {tj(
            'Every analysis uses the single {id} skill, with all playbooks, scripts, references and sub-skills inside one folder.',
            { id: <code className="font-mono">{SKILL_ID}</code> }
          )}
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" icon={<Plus size={13} />} onClick={() => void api.initSkill()}>
            {t('Restore built-in skill')}
          </Button>
          <Button
            icon={<FolderOpen size={13} />}
            onClick={async () => {
              const p = await api.pickFolder(
                t('Choose the {id} skill folder (containing SKILL.md)', { id: SKILL_ID })
              )
              if (p) await doImport(p)
            }}
          >
            {t('Import folder…')}
          </Button>
        </div>
        {error && <p className="mt-3 text-[12.5px] text-red-600">{error}</p>}
      </Empty>
    </div>
  )
}

// ---------------------------------------------------------------- editor

function SkillEditor({ skill }: { skill: SkillInfo }): React.JSX.Element {
  const prompt = usePrompt()
  const tree = usePaneWidth('skill-files', { def: 256, min: 180, max: 480 })
  const [files, setFiles] = useState<SkillFile[]>([])
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [openPath, setOpenPath] = useState('SKILL.md')
  const [content, setContent] = useState('')
  const [original, setOriginal] = useState('')
  const [info, setInfo] = useState<{ binary: boolean; tooLarge: boolean; size: number } | null>(
    null
  )
  const [preview, setPreview] = useState(false)
  const [status, setStatus] = useState('')
  const [view, setView] = useState<'file' | 'scripts' | 'suggestions'>('file')
  const dirty = content !== original
  const suggestionCount = useSkillSuggestions().length

  const loadFiles = useCallback(() => {
    void api.listSkillFiles().then(setFiles)
  }, [])
  useEffect(() => {
    loadFiles()
    return api.on('skill:changed', loadFiles)
  }, [loadFiles])

  const showFile = useCallback((rel: string, r: SkillFileContent | null) => {
    setOpenPath(rel)
    setContent(r?.content ?? '')
    setOriginal(r?.content ?? '')
    setInfo(r ? { binary: r.binary, tooLarge: r.tooLarge, size: r.size } : null)
    setPreview(false)
    const ancestors = ancestorDirs(rel)
    if (ancestors.length) {
      setCollapsed((prev) => {
        if (!ancestors.some((d) => prev.has(d))) return prev
        const next = new Set(prev)
        for (const d of ancestors) next.delete(d)
        return next
      })
    }
  }, [])

  const openFile = useCallback(
    async (rel: string) => showFile(rel, await api.readSkillFile(rel).catch(() => null)),
    [showFile]
  )

  useEffect(() => {
    let alive = true
    void api
      .readSkillFile('SKILL.md')
      .catch(() => null)
      .then((r) => alive && showFile('SKILL.md', r))
    return () => {
      alive = false
    }
  }, [showFile])

  const save = useCallback(async () => {
    if (!dirty || info?.binary || info?.tooLarge) return
    const saved = await api.writeSkillFile(openPath, content)
    // SKILL.md comes back with the bumped version; keep anything typed while saving
    setContent((cur) => (cur === content ? saved.content : cur))
    setOriginal(saved.content)
    setStatus(
      saved.version
        ? t('Saved {file} · skill version {version}', { file: openPath, version: saved.version })
        : t('Saved {file}', { file: openPath })
    )
    setTimeout(() => setStatus(''), 2500)
  }, [dirty, info, openPath, content])

  const switchTo = async (rel: string): Promise<void> => {
    setView('file')
    if (rel === openPath) return
    if (
      dirty &&
      !(await api.confirm(
        t('Discard unsaved changes to {file}?', { file: openPath }),
        undefined,
        t('Discard')
      ))
    )
      return
    await openFile(rel)
  }

  const toggleDir = (dir: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(dir)) next.delete(dir)
      else next.add(dir)
      return next
    })
  }

  const hasScripts = files.some((f) => !f.isDir && SCRIPT_RE.test(f.path))
  const filePaths = useMemo(
    () => new Set(files.filter((f) => !f.isDir).map((f) => f.path)),
    [files]
  )
  const folderOfOpen = openPath.includes('/')
    ? openPath.slice(0, openPath.lastIndexOf('/') + 1)
    : ''
  const isMd = /\.md$/i.test(openPath)

  const visibleTree = useMemo(
    () => files.filter((f) => !ancestorDirs(f.path).some((d) => collapsed.has(d))),
    [files, collapsed]
  )

  const importFolder = async (): Promise<void> => {
    if (
      dirty &&
      !(await api.confirm(
        t('Discard unsaved changes to {file}?', { file: openPath }),
        undefined,
        t('Discard')
      ))
    )
      return
    const p = await api.pickFolder(
      t('Choose a folder for {id} (containing SKILL.md)', { id: SKILL_ID })
    )
    if (!p) return
    let r = await api.importSkill(p, false)
    if (!r.ok && r.exists) {
      if (
        !(await api.confirm(
          t('Replace "{id}" with this folder?', { id: SKILL_ID }),
          t('Your edits to the app copy will be replaced.'),
          t('Replace')
        ))
      )
        return
      r = await api.importSkill(p, true)
    }
    if (r.ok) {
      await openFile('SKILL.md')
      setStatus(t('Imported {id}', { id: SKILL_ID }))
      setTimeout(() => setStatus(''), 3000)
    } else if (r.error) {
      setStatus(r.error)
    }
  }

  return (
    <div
      className="flex h-full flex-col bg-white"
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
            <h1 className="flex items-center gap-2 text-[16px] font-semibold tracking-[-0.015em] text-gray-900">
              <Sparkles size={15} className="text-brand-500" />
              {skill.id}
              <span
                className="font-mono text-[12px] font-normal text-gray-500"
                title={t(
                  "metadata.version in SKILL.md, whose last number goes up with every change saved here, then a fingerprint of the skill's files that changes with any edit, also ones made outside the app. Analyses record both, so their suggested skill updates say which version they are for."
                )}
              >
                {skillVersionLabel(skill)}
              </span>
            </h1>
            <p className="mt-0.5 line-clamp-2 text-[12px] text-gray-500">
              {skill.description || t('Diagnosis skill used by every analysis.')}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
            <Button
              size="sm"
              icon={<Upload size={12} />}
              title={t(
                'Link this skill into ~/.claude/skills (a folder link, not a copy), so Claude Code in the terminal always uses this copy'
              )}
              onClick={async () => {
                let r = await api.installSkillToClaude(false)
                if (!r.ok && r.exists) {
                  if (
                    !(await api.confirm(
                      t('Replace {path}?', { path: r.path ?? '' }),
                      t(
                        'The folder in ~/.claude/skills is replaced by a link to this app copy. Edits from Claude Code then change this copy directly.'
                      ),
                      t('Replace')
                    ))
                  )
                    return
                  r = await api.installSkillToClaude(true)
                }
                if (r.ok) setStatus(t('Linked {path}', { path: r.path ?? '' }))
              }}
            >
              {t('Install to Claude Code')}
            </Button>
            <Button size="sm" icon={<Import size={12} />} onClick={() => void importFolder()}>
              {t('Import')}
            </Button>
            <Button
              size="sm"
              icon={<Download size={12} />}
              onClick={async () => {
                const p = await api.exportSkill()
                if (p) setStatus(t('Exported to {path}', { path: p }))
              }}
            >
              {t('Export')}
            </Button>
            <Button size="sm" icon={<FolderOpen size={12} />} onClick={() => api.revealSkill()}>
              {t('Folder')}
            </Button>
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
        <div
          style={{ width: tree.width }}
          className="relative flex shrink-0 flex-col border-r border-black/[0.08] bg-canvas/70"
        >
          <div className="border-b border-black/[0.07] p-2">
            <SegmentedControl
              size="sm"
              className="w-full [&>button]:flex-1"
              value={view}
              onChange={setView}
              ariaLabel={t('Skill view')}
              options={[
                { value: 'file', label: t('Files') },
                ...(hasScripts
                  ? [
                      {
                        value: 'scripts' as const,
                        label: t('Scripts'),
                        title: t(
                          "What each script does and how to call it, --help, the skill's self-test"
                        )
                      }
                    ]
                  : []),
                {
                  value: 'suggestions' as const,
                  label: suggestionCount ? t('Ideas ({n})', { n: suggestionCount }) : t('Ideas'),
                  title: t('Changes to the skill that agents suggested while analysing dumps')
                }
              ]}
            />
          </div>
          <div className="flex items-center gap-0.5 border-b border-black/[0.07] px-2.5 py-1.5">
            <span className="flex-1 text-[11px] font-semibold text-gray-500">{t('Files')}</span>
            <IconBtn
              title={t('New file')}
              onClick={async () => {
                const rel = await prompt(t('New file'), {
                  defaultValue: `${folderOfOpen}`,
                  label: t('Path inside the skill (e.g. references/playbook_foo.md)'),
                  okLabel: t('Create')
                })
                if (!rel || rel.endsWith('/')) return
                try {
                  await api.createSkillPath(rel, false)
                  await switchTo(rel)
                } catch (e) {
                  setStatus(ipcError(e))
                }
              }}
            >
              <FilePlus size={13} />
            </IconBtn>
            <IconBtn
              title={t('New folder')}
              onClick={async () => {
                const rel = await prompt(t('New folder'), {
                  label: t('Folder path inside the skill'),
                  okLabel: t('Create')
                })
                if (rel)
                  await api
                    .createSkillPath(rel, true)
                    .catch((e) => setStatus(String(e.message ?? e)))
              }}
            >
              <FolderPlus size={13} />
            </IconBtn>
            <IconBtn
              title={t('Rename / move the open file')}
              onClick={async () => {
                if (openPath === 'SKILL.md') {
                  setStatus(t('SKILL.md cannot be renamed.'))
                  return
                }
                const to = await prompt(t('Rename {file}', { file: openPath }), {
                  defaultValue: openPath,
                  label: t('New path'),
                  okLabel: t('Rename')
                })
                if (!to || to === openPath) return
                if (dirty) await save()
                try {
                  await api.renameSkillPath(openPath, to)
                  await openFile(to)
                } catch (e) {
                  setStatus(ipcError(e))
                }
              }}
            >
              <Pencil size={12} />
            </IconBtn>
            <IconBtn
              title={t('Delete the open file')}
              onClick={async () => {
                if (openPath === 'SKILL.md') {
                  setStatus(t('SKILL.md is required and cannot be deleted.'))
                  return
                }
                if (
                  await api.confirm(t('Delete {file}?', { file: openPath }), undefined, t('Delete'))
                ) {
                  await api.deleteSkillPath(openPath)
                  await openFile('SKILL.md')
                }
              }}
            >
              <Trash2 size={12} />
            </IconBtn>
          </div>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
            {visibleTree.map((f) => {
              const depth = f.path.split('/').length - 1
              const name = f.path.split('/').pop()
              const active = f.path === openPath && view === 'file'
              const isCollapsed = f.isDir && collapsed.has(f.path)
              return (
                <button
                  key={f.path}
                  onClick={() => (f.isDir ? toggleDir(f.path) : void switchTo(f.path))}
                  className={cx(
                    'flex w-full items-center gap-1.5 rounded-[6px] py-1 pr-2 text-left text-[12.5px] transition-colors',
                    f.isDir
                      ? 'font-medium text-gray-600 hover:bg-black/[0.04]'
                      : 'text-gray-700 hover:bg-black/[0.045]',
                    active && 'bg-brand-500/[0.12] font-medium text-brand-700'
                  )}
                  style={{ paddingLeft: 8 + depth * 14 }}
                  title={f.isDir ? f.path : `${f.path} (${formatBytes(f.size)})`}
                >
                  {f.isDir ? (
                    <>
                      <ChevronRight
                        size={11}
                        className={cx(
                          'shrink-0 text-gray-400 transition-transform',
                          !isCollapsed && 'rotate-90'
                        )}
                      />
                      <Folder size={13} className="shrink-0 text-gray-400" />
                    </>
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
          {tree.handle}
        </div>

        {/* scripts overview, or the editor */}
        {view === 'suggestions' ? (
          <div className="min-w-0 flex-1">
            <SkillSuggestions onOpen={(p) => void switchTo(p)} files={filePaths} />
          </div>
        ) : view === 'scripts' && hasScripts ? (
          <div className="min-w-0 flex-1">
            <SkillScripts onOpen={(p) => void switchTo(p)} unsaved={dirty ? openPath : undefined} />
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-black/[0.07] bg-[#fafafa] px-3.5 py-1.5">
              <span className="font-mono text-[12px] font-medium text-gray-700">{openPath}</span>
              {dirty && (
                <span className="h-2 w-2 rounded-full bg-brand-500" title={t('Unsaved changes')} />
              )}
              <span className="flex-1 truncate text-[12px] text-emerald-600">{status}</span>
              {isMd && (
                <Button
                  size="sm"
                  variant={preview ? 'primary' : 'ghost'}
                  icon={<Eye size={12} />}
                  onClick={() => setPreview(!preview)}
                >
                  {t('Preview')}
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
                {t('Save')}
              </Button>
            </div>
            <div className="min-h-0 flex-1">
              {info?.binary ? (
                <Empty title={t('Binary file')}>
                  {t("This file can't be edited here ({size}).", { size: formatBytes(info.size) })}
                </Empty>
              ) : info?.tooLarge ? (
                <Empty title={t('File too large to edit here')}>
                  {t('{size} — open the skill folder to edit it.', {
                    size: formatBytes(info.size)
                  })}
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
