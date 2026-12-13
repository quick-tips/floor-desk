import { useCallback, useEffect, useState } from 'react'
import { FileCode, ListChecks, Loader2, Pencil, RefreshCw, SquareTerminal, X } from 'lucide-react'
import type { SkillScript, SkillScriptRun } from '../../../shared/types'
import { api } from '../lib/hooks'
import { cx } from '../lib/cls'
import { Badge, Button, Empty } from './ui'
import { ipcError } from '../lib/format'
import { t, tp } from '../lib/i18n'

const AMBER = '#ff9f0a'

/**
 * Overview of the skill's scripts: what each script does and how to call it (from its docstring),
 * which ones have uncommitted changes, and buttons to show a script's --help or run the skill's
 * self-test. Editing happens in the file editor (onOpen).
 */
export function SkillScripts({
  onOpen,
  unsaved
}: {
  onOpen: (path: string) => void
  /** Path of a file with unsaved edits, if any (runs use the saved file). */
  unsaved?: string
}): React.JSX.Element {
  const [scripts, setScripts] = useState<SkillScript[] | null>(null)
  const [run, setRun] = useState<{ title: string; result?: SkillScriptRun; error?: string } | null>(
    null
  )
  const [running, setRunning] = useState(false)

  const load = useCallback(() => {
    void api
      .listSkillScripts()
      .then(setScripts)
      .catch(() => setScripts([]))
  }, [])
  useEffect(() => {
    load()
    return api.on('skill:changed', load)
  }, [load])

  const start = async (title: string, rel: string, args: string[]): Promise<void> => {
    setRunning(true)
    setRun({ title })
    try {
      setRun({ title, result: await api.runSkillScript(rel, args) })
    } catch (e) {
      setRun({ title, error: ipcError(e) })
    } finally {
      setRunning(false)
    }
  }

  const name = (p: string): string => p.replace(/^scripts\//, '')
  const selftest = scripts?.find((s) => s.path === 'scripts/selftest.py')
  const changed = scripts?.filter((s) => s.git).length ?? 0

  if (scripts && scripts.length === 0)
    return (
      <Empty icon={<FileCode size={30} strokeWidth={1.6} />} title={t('No scripts')}>
        {t('No Python scripts in scripts/.')}
      </Empty>
    )

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center gap-2 border-b border-black/[0.07] bg-[#fafafa] px-4 py-2">
        <span className="text-[12px] font-semibold text-gray-800">
          {scripts ? t('{n} scripts', { n: scripts.length }) : t('Loading scripts…')}
        </span>
        {changed > 0 && (
          <span
            className="text-[11.5px] font-medium text-amber-700"
            title={t("Uncommitted changes in the skill's git repository")}
          >
            {t('{n} with uncommitted changes', { n: changed })}
          </span>
        )}
        <span className="flex-1" />
        {selftest && (
          <Button
            size="sm"
            variant="primary"
            icon={
              running ? <Loader2 size={12} className="animate-spin" /> : <ListChecks size={12} />
            }
            disabled={running}
            title={t(
              'Run scripts/selftest.py: the scripts on the dumps the playbooks were built from, checking their key findings (about 10-60 s)'
            )}
            onClick={() => start(t('Self-test'), selftest.path, [])}
          >
            {t('Run self-test')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw size={12} />}
          onClick={load}
          title={t('Reload')}
        >
          {t('Reload')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {scripts?.map((s) => (
          <div
            key={s.path}
            className="border-b border-black/[0.055] px-4 py-3 transition-colors hover:bg-black/[0.02]"
          >
            <div className="flex items-center gap-2">
              <FileCode size={14} className="shrink-0 text-brand-500" />
              <button
                className="font-mono text-[13px] font-semibold text-gray-900 hover:text-brand-600 hover:underline"
                onClick={() => onOpen(s.path)}
                title={t('Open {file} in the editor', { file: s.path })}
              >
                {name(s.path)}
              </button>
              {s.module && <Badge>{t('shared module')}</Badge>}
              {s.git && (
                <Badge color={AMBER}>
                  {s.git === 'new' ? t('new, not committed') : t('changed, not committed')}
                </Badge>
              )}
              {unsaved === s.path && <Badge color={AMBER}>{t('unsaved edits')}</Badge>}
              <span className="text-[11px] text-gray-400 tabular-nums">
                {tp(s.lines, '{n} line', '{n} lines')}
              </span>
              <span className="flex-1" />
              {!s.module && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<SquareTerminal size={12} />}
                  disabled={running}
                  onClick={() => start(`${name(s.path)} --help`, s.path, ['--help'])}
                >
                  --help
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                icon={<Pencil size={12} />}
                onClick={() => onOpen(s.path)}
              >
                {t('Edit')}
              </Button>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-gray-600">
              {s.summary || t('No docstring.')}
            </p>
            {s.usage.length > 0 && (
              <div className="mt-1.5 space-y-0.5 rounded-[7px] bg-canvas px-2.5 py-1.5">
                {s.usage.map((u) => (
                  <code
                    key={u}
                    className="block truncate font-mono text-[11px] text-gray-600"
                    title={u}
                  >
                    {u}
                  </code>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      {run && (
        <div className="flex max-h-[45%] min-h-32 flex-col border-t border-black/[0.1] bg-canvas">
          <div className="flex items-center gap-2 border-b border-black/[0.06] px-4 py-2 text-[12px]">
            <span className="font-semibold text-gray-900">{run.title}</span>
            {running && <span className="text-gray-500">{t('running…')}</span>}
            {run.result && (
              <span
                className={cx(
                  'font-medium tabular-nums',
                  run.result.code === 0 && !run.result.timedOut
                    ? 'text-emerald-700'
                    : 'text-red-700'
                )}
              >
                {run.result.timedOut
                  ? t('stopped after the time limit')
                  : t('exit code {code}', { code: run.result.code ?? '-' })}{' '}
                ({t('{n} s', { n: (run.result.ms / 1000).toFixed(1) })})
              </span>
            )}
            {run.result && unsaved && (
              <span className="text-amber-700">
                {t('unsaved edits in {file} were not used', { file: name(unsaved) })}
              </span>
            )}
            <span className="flex-1" />
            {!running && (
              <button
                className="flex h-6 w-6 items-center justify-center rounded-full text-gray-400 hover:bg-black/[0.06] hover:text-gray-800"
                title={t('Close')}
                onClick={() => setRun(null)}
              >
                <X size={13} />
              </button>
            )}
          </div>
          <pre className="selectable min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-4 py-2.5 font-mono text-[11.5px] text-gray-800">
            {run.error ??
              (run.result
                ? [
                    `$ ${run.result.command}`,
                    run.result.stdout.trimEnd(),
                    run.result.stderr.trim() ? `--- stderr\n${run.result.stderr.trimEnd()}` : ''
                  ]
                    .filter(Boolean)
                    .join('\n')
                : '')}
          </pre>
        </div>
      )}
    </div>
  )
}
