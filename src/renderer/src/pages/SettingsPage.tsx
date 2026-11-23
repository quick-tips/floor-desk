import { useState } from 'react'
import { CheckCircle2, FolderOpen, Plus, Save, Search, X, XCircle } from 'lucide-react'
import type { Settings } from '../../../shared/types'
import { Button, Field } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useSettings } from '../lib/hooks'
import { EFFORTS, MODELS } from '../lib/constants'

export default function SettingsPage(): React.JSX.Element {
  const loaded = useSettings()
  if (!loaded) return <div className="p-6 text-sm text-slate-500">Loading…</div>
  return <SettingsForm initial={loaded} />
}

function SettingsForm({ initial }: { initial: Settings }): React.JSX.Element {
  const [s, setS] = useState<Settings>(initial)
  const [test, setTest] = useState<{ ok: boolean; output: string } | null>(null)
  const [msg, setMsg] = useState('')
  const [toolsText, setToolsText] = useState<string | null>(null)

  const set = <K extends keyof Settings>(k: K, v: Settings[K]): void => setS({ ...s, [k]: v })

  const save = async (): Promise<void> => {
    const patch: Settings = {
      ...s,
      allowedTools: (toolsText ?? s.allowedTools.join(', '))
        .split(/[,\s]+/)
        .map((x) => x.trim())
        .filter(Boolean)
    }
    const r = await api.saveSettings(patch)
    setS(r)
    setToolsText(null)
    setMsg('Settings saved')
    setTimeout(() => setMsg(''), 2500)
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-8 p-6">
        <div className="flex items-center gap-3">
          <h1 className="flex-1 text-lg font-semibold">Settings</h1>
          <span className="text-sm text-emerald-400">{msg}</span>
          <Button variant="primary" icon={<Save size={15} />} onClick={save}>
            Save
          </Button>
        </div>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-200">Claude agent</h2>
          <Field
            label="Claude Code CLI"
            hint="Analyses run your installed Claude Code headless (claude -p) with your existing login. Run `claude` once in a terminal to sign in."
          >
            <div className="flex gap-2">
              <input
                className={cx(inputCls, 'font-mono')}
                value={s.claudePath}
                onChange={(e) => set('claudePath', e.target.value)}
              />
              <Button
                icon={<Search size={14} />}
                onClick={async () => set('claudePath', await api.detectClaude())}
              >
                Detect
              </Button>
              <Button onClick={async () => setTest(await api.testClaude(s.claudePath))}>
                Test
              </Button>
            </div>
          </Field>
          {test && (
            <div
              className={cx(
                'flex items-center gap-2 text-sm',
                test.ok ? 'text-emerald-400' : 'text-rose-300'
              )}
            >
              {test.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
              <span className="font-mono text-xs">{test.output}</span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Default model">
              <select
                className={inputCls}
                value={s.model}
                onChange={(e) => set('model', e.target.value)}
              >
                {MODELS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.value ? m.label : "Claude Code's configured model"}
                  </option>
                ))}
                {s.model && !MODELS.some((m) => m.value === s.model) && (
                  <option value={s.model}>{s.model}</option>
                )}
              </select>
            </Field>
            <Field label="Default effort">
              <select
                className={inputCls}
                value={s.effort}
                onChange={(e) => set('effort', e.target.value)}
              >
                {EFFORTS.map((x) => (
                  <option key={x} value={x}>
                    {x || 'Claude Code default'}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field
            label="Allowed tools"
            hint="Runs use --permission-mode dontAsk: only these tools work, anything else is refused instead of prompting. The dump folder is added read-only by instruction; the agent works in its own workspace folder."
          >
            <input
              className={cx(inputCls, 'font-mono')}
              value={toolsText ?? s.allowedTools.join(', ')}
              onChange={(e) => setToolsText(e.target.value)}
            />
          </Field>
          <Field
            label="Max spend per turn (USD)"
            hint="Optional --max-budget-usd cap. Leave empty for no cap."
          >
            <input
              className={cx(inputBase, 'w-40 shrink-0')}
              type="number"
              min={0}
              step={0.5}
              value={s.maxBudgetUsd ?? ''}
              onChange={(e) =>
                set('maxBudgetUsd', e.target.value === '' ? null : Number(e.target.value))
              }
            />
          </Field>
          <Field
            label="Extra instructions for every analysis"
            hint="Appended to the agent's system prompt, after the robot type notes."
          >
            <textarea
              className={cx(inputCls, 'h-28 resize-y font-mono text-xs')}
              value={s.extraInstructions}
              onChange={(e) => set('extraInstructions', e.target.value)}
              placeholder={
                'e.g. Write reports in English and Chinese.\nAlways include a table of fault codes with first/last occurrence.'
              }
            />
          </Field>
        </section>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-200">Log library</h2>
          <Field
            label="Watched folders"
            hint="Indexed in place and watched for new dumps. Archives without an extracted folder next to them are extracted into the library."
          >
            <div className="space-y-1.5">
              {s.watchFolders.map((w, i) => (
                <div key={w} className="flex items-center gap-2">
                  <span className="flex-1 truncate rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs">
                    {w}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<FolderOpen size={13} />}
                    onClick={() => api.openPath(w)}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<X size={13} />}
                    onClick={() =>
                      set(
                        'watchFolders',
                        s.watchFolders.filter((_, j) => j !== i)
                      )
                    }
                  />
                </div>
              ))}
              <Button
                size="sm"
                icon={<Plus size={13} />}
                onClick={async () => {
                  const p = await api.pickFolder('Watch a folder for robot log dumps')
                  if (p && !s.watchFolders.includes(p)) set('watchFolders', [...s.watchFolders, p])
                }}
              >
                Add watched folder
              </Button>
            </div>
          </Field>
          <Field
            label="Library folder"
            hint="Where dumps added by drag & drop / browse are copied, and archives are extracted."
          >
            <div className="flex gap-2">
              <input
                className={cx(inputCls, 'font-mono text-xs')}
                value={s.libraryDir}
                onChange={(e) => set('libraryDir', e.target.value)}
              />
              <Button
                onClick={async () => {
                  const p = await api.pickFolder('Choose the library folder')
                  if (p) set('libraryDir', p)
                }}
              >
                Browse
              </Button>
              <Button
                variant="ghost"
                icon={<FolderOpen size={14} />}
                onClick={() => api.openPath(s.libraryDir)}
              />
            </div>
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={s.copyOnImport}
              onChange={(e) => set('copyOnImport', e.target.checked)}
            />
            <span>
              Copy dump folders into the library when added by drag &amp; drop / browse
              <span className="block text-xs text-slate-500">
                Off: the folder is indexed where it is (no extra disk space).
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={s.autoExtractWatched}
              onChange={(e) => set('autoExtractWatched', e.target.checked)}
            />
            <span>
              Auto-extract archives (.tar.gz, .7z, .zip) found in watched folders
              <span className="block text-xs text-slate-500">
                Uses Windows&apos; built-in tar; no 7-Zip needed.
              </span>
            </span>
          </label>
        </section>
      </div>
    </div>
  )
}
