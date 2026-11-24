import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle
} from 'lucide-react'
import {
  AGENT_LABELS,
  type AgentKind,
  type Settings,
  type VosStatus,
  type VosTestResult
} from '../../../shared/types'
import { Button, Field } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useAgyModels, useSettings } from '../lib/hooks'
import { agyEffortsFor, EFFORTS, MODELS, normalizeAgySelection } from '../lib/constants'

export default function SettingsPage(): React.JSX.Element {
  const loaded = useSettings()
  if (!loaded) return <div className="p-6 text-sm text-slate-500">Loading…</div>
  return <SettingsForm initial={loaded} />
}

function SettingsForm({ initial }: { initial: Settings }): React.JSX.Element {
  const [s, setS] = useState<Settings>(initial)
  const [msg, setMsg] = useState('')
  const [toolsText, setToolsText] = useState<string | null>(null)
  const [agyAllowText, setAgyAllowText] = useState<string | null>(null)
  const [agyDenyText, setAgyDenyText] = useState<string | null>(null)
  // `agy models` asks the server: list them once agy is the default or the model list is opened
  const [agyModelsWanted, setAgyModelsWanted] = useState(
    initial.agent === 'agy' || !!initial.agyModel || !!initial.agyEffort
  )
  const agy = useAgyModels(agyModelsWanted)
  const agySelection = normalizeAgySelection(agy.models, s.agyModel, s.agyEffort)
  const agyEfforts = agyEffortsFor(agy.models, agySelection.model)
  const agyEffortAdjustable = agyEfforts.length > 0
  const [vosPassword, setVosPassword] = useState('')
  const [vosStatus, setVosStatus] = useState<VosStatus | null>(null)
  const [vosTest, setVosTest] = useState<VosTestResult | null>(null)
  const [vosTesting, setVosTesting] = useState(false)

  useEffect(() => {
    void api.vosStatus().then(setVosStatus)
  }, [])

  const set = <K extends keyof Settings>(k: K, v: Settings[K]): void => setS({ ...s, [k]: v })

  const testVos = async (fingerprint = s.vosCertFingerprint): Promise<void> => {
    setVosTesting(true)
    setVosTest(null)
    try {
      setVosTest(
        await api.vosTest({
          server: s.vosServer,
          protocol: s.vosProtocol,
          user: s.vosUser,
          password: vosPassword,
          fingerprint
        })
      )
    } catch (e) {
      setVosTest({ ok: false, message: e instanceof Error ? e.message : String(e) })
    } finally {
      setVosTesting(false)
    }
  }

  const save = async (): Promise<void> => {
    const lines = (text: string | null, current: string[]): string[] =>
      (text ?? current.join('\n'))
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean)
    const patch: Settings = {
      ...s,
      agyModel: agySelection.model,
      agyEffort: agyEffortAdjustable ? agySelection.effort : '',
      allowedTools: (toolsText ?? s.allowedTools.join(', '))
        .split(/[,\s]+/)
        .map((x) => x.trim())
        .filter(Boolean),
      agyAllow: lines(agyAllowText, s.agyAllow),
      agyDeny: lines(agyDenyText, s.agyDeny)
    }
    const r = await api.saveSettings(patch)
    setS(r)
    setToolsText(null)
    setAgyAllowText(null)
    setAgyDenyText(null)
    let saved = 'Settings saved'
    if (vosPassword) {
      try {
        await api.vosSetPassword(vosPassword)
        setVosPassword('')
        setVosStatus(await api.vosStatus())
      } catch (e) {
        saved = `Settings saved, but not the VOS password: ${e instanceof Error ? e.message : String(e)}`
      }
    }
    setMsg(saved)
    setTimeout(() => setMsg(''), 4000)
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
          <h2 className="text-sm font-semibold text-slate-200">Agent</h2>
          <Field
            group
            label="Run new analyses with"
            hint="The other agent can still be picked in New analysis. Follow-ups use the agent the analysis started with."
          >
            <div className="flex gap-1.5">
              {(Object.keys(AGENT_LABELS) as AgentKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    set('agent', k)
                    if (k === 'agy') setAgyModelsWanted(true)
                  }}
                  className={cx(
                    'rounded-full border px-3 py-1 text-xs',
                    s.agent === k
                      ? 'border-sky-500 bg-sky-950 text-sky-200'
                      : 'border-slate-700 text-slate-400 hover:text-slate-200'
                  )}
                >
                  {AGENT_LABELS[k]}
                </button>
              ))}
            </div>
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
          <h2 className="text-sm font-semibold text-slate-200">Claude Code</h2>
          <CliPathField
            kind="claude"
            label="Claude Code CLI"
            hint="Analyses run your installed Claude Code headless (claude -p) with your existing login. Run `claude` once in a terminal to sign in."
            value={s.claudePath}
            onChange={(v) => set('claudePath', v)}
          />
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
        </section>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-200">Antigravity (agy)</h2>
          <CliPathField
            kind="agy"
            label="agy CLI"
            hint="Analyses run the Antigravity CLI headless (agy --print, stream-json) with your existing login. Run `agy` once in a terminal to sign in."
            value={s.agyPath}
            onChange={(v) => set('agyPath', v)}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Default model"
              hint={
                agy.loading
                  ? 'Loading models from agy…'
                  : agy.error
                    ? `Could not list models: ${agy.error}`
                    : 'From `agy models`.'
              }
            >
              <div className="flex gap-2">
                <select
                  className={inputCls}
                  value={agySelection.model}
                  onFocus={() => setAgyModelsWanted(true)}
                  onChange={(e) => {
                    const nextModel = e.target.value
                    const nextEfforts = agyEffortsFor(agy.models, nextModel)
                    setS({
                      ...s,
                      agyModel: nextModel,
                      agyEffort: nextEfforts.includes(agySelection.effort)
                        ? agySelection.effort
                        : ''
                    })
                  }}
                >
                  <option value="">agy&apos;s configured model</option>
                  {agy.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  {agySelection.model && !agy.models.some((m) => m.id === agySelection.model) && (
                    <option value={agySelection.model}>{agySelection.model}</option>
                  )}
                </select>
                <Button
                  title="List the models again"
                  icon={<RefreshCw size={14} className={cx(agy.loading && 'animate-spin')} />}
                  onClick={() => {
                    setAgyModelsWanted(true)
                    agy.refresh()
                  }}
                />
              </div>
            </Field>
            <Field
              label="Default effort"
              hint={!agyEffortAdjustable ? 'Not adjustable for this model.' : undefined}
            >
              <select
                className={inputCls}
                value={agyEffortAdjustable ? agySelection.effort : ''}
                disabled={!agyEffortAdjustable}
                onFocus={() => setAgyModelsWanted(true)}
                onChange={(e) =>
                  setS({ ...s, agyModel: agySelection.model, agyEffort: e.target.value })
                }
              >
                <option value="">{agyEffortAdjustable ? 'agy default' : 'Not adjustable'}</option>
                {agyEfforts.map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Allow rules"
              hint="agy permission rules, one per line, e.g. command(*) or command(python). Headless runs cannot ask, so actions that need approval are refused."
            >
              <textarea
                className={cx(inputCls, 'h-24 resize-y font-mono text-xs')}
                value={agyAllowText ?? s.agyAllow.join('\n')}
                onChange={(e) => setAgyAllowText(e.target.value)}
              />
            </Field>
            <Field
              label="Deny rules"
              hint="Always refused. Writing into the dump folder is always denied as well."
            >
              <textarea
                className={cx(inputCls, 'h-24 resize-y font-mono text-xs')}
                value={agyDenyText ?? s.agyDeny.join('\n')}
                onChange={(e) => setAgyDenyText(e.target.value)}
              />
            </Field>
          </div>
          <p className="text-xs text-slate-500">
            Unlike Claude Code, agy also loads your global customizations (~/.gemini/config: skills,
            rules, MCP servers) next to the skills copied into the workspace. agy reports no cost.
          </p>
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

        <section className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-200">VOS (Vehicle Operation Suit)</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Reads each robot&apos;s Error History from the VOS server, shows it next to the dump
              and gives the errors around the collection time to the agent. Read-only: nothing is
              changed in VOS.
            </p>
          </div>
          <Field
            label="Server"
            hint="The address you log in to in the VOS app (host:port). Detect reads it from the installed VOS app."
          >
            <div className="flex gap-2">
              <select
                className={cx(inputBase, 'w-24 shrink-0')}
                value={s.vosProtocol}
                onChange={(e) => set('vosProtocol', e.target.value as Settings['vosProtocol'])}
              >
                <option value="https">https</option>
                <option value="http">http</option>
              </select>
              <input
                className={cx(inputCls, 'font-mono')}
                placeholder="192.168.54.162:11015"
                value={s.vosServer}
                onChange={(e) => set('vosServer', e.target.value)}
              />
              <Button
                icon={<Search size={14} />}
                onClick={async () => {
                  const d = await api.vosDetect()
                  if (d) {
                    setS({
                      ...s,
                      vosServer: d.server,
                      vosProtocol: d.protocol,
                      vosUser: d.user || s.vosUser
                    })
                    setVosTest(null)
                  } else {
                    setVosTest({ ok: false, message: 'The VOS app settings were not found' })
                  }
                }}
              >
                Detect
              </Button>
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="User">
              <input
                className={inputCls}
                value={s.vosUser}
                onChange={(e) => set('vosUser', e.target.value)}
                autoComplete="off"
              />
            </Field>
            <Field
              label="Password"
              hint={
                vosStatus?.hasPassword ? (
                  <>
                    A password is saved (encrypted with your Windows login).{' '}
                    <button
                      type="button"
                      className="text-sky-400 hover:underline"
                      onClick={async () => {
                        await api.vosSetPassword('')
                        setVosStatus(await api.vosStatus())
                      }}
                    >
                      Forget it
                    </button>
                  </>
                ) : (
                  'Saved encrypted with your Windows login when you click Save.'
                )
              }
            >
              <input
                className={inputCls}
                type="password"
                autoComplete="new-password"
                placeholder={vosStatus?.hasPassword ? '•••••••• (saved)' : ''}
                value={vosPassword}
                onChange={(e) => setVosPassword(e.target.value)}
              />
            </Field>
          </div>
          <div className="flex items-center gap-3">
            <Button
              disabled={vosTesting || !s.vosServer.trim()}
              icon={vosTesting ? <Loader2 size={14} className="animate-spin" /> : undefined}
              onClick={() => testVos()}
            >
              Test connection
            </Button>
            {s.vosCertFingerprint && (
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-slate-400">
                <ShieldCheck size={13} className="shrink-0 text-emerald-400" />
                <span className="truncate" title={s.vosCertFingerprint}>
                  Trusted certificate {s.vosCertFingerprint.slice(0, 24)}…
                </span>
                <button
                  className="shrink-0 text-sky-400 hover:underline"
                  onClick={() => set('vosCertFingerprint', '')}
                >
                  Forget
                </button>
              </span>
            )}
          </div>
          {vosTest && (
            <div
              className={cx(
                'flex items-start gap-2 text-sm',
                vosTest.ok ? 'text-emerald-400' : 'text-rose-300'
              )}
            >
              {vosTest.ok ? (
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
              ) : (
                <XCircle size={15} className="mt-0.5 shrink-0" />
              )}
              <span>
                {vosTest.message}
                {vosTest.ok && (
                  <span className="text-slate-400"> Click Save to keep these settings.</span>
                )}
              </span>
            </div>
          )}
          {vosTest && !vosTest.ok && vosTest.untrustedCert && (
            <div className="space-y-2 rounded-md border border-amber-800/60 bg-amber-950/20 p-3 text-sm">
              <div className="flex items-center gap-2 font-medium text-amber-200">
                <ShieldAlert size={15} />
                {vosTest.untrustedCert.changed ? 'Certificate changed' : 'Untrusted certificate'}
              </div>
              <dl className="grid grid-cols-[90px_1fr] gap-x-3 gap-y-0.5 text-xs selectable">
                <dt className="text-slate-500">Subject</dt>
                <dd className="break-all">{vosTest.untrustedCert.subject || '—'}</dd>
                <dt className="text-slate-500">Issuer</dt>
                <dd className="break-all">{vosTest.untrustedCert.issuer || '—'}</dd>
                <dt className="text-slate-500">Expires</dt>
                <dd>{vosTest.untrustedCert.validTo}</dd>
                <dt className="text-slate-500">Fingerprint</dt>
                <dd className="break-all font-mono">{vosTest.untrustedCert.fingerprint}</dd>
              </dl>
              <p className="text-xs text-slate-400">
                VOS servers usually use a self-signed certificate. Trust it only if this is your VOS
                server: the app will then accept exactly this certificate for VOS and nothing else.
              </p>
              <Button
                size="sm"
                icon={<ShieldCheck size={13} />}
                onClick={() => {
                  const fp = vosTest.untrustedCert!.fingerprint
                  set('vosCertFingerprint', fp)
                  void testVos(fp)
                }}
              >
                Trust this certificate and test again
              </Button>
            </div>
          )}
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={s.vosAutoFetch}
              onChange={(e) => set('vosAutoFetch', e.target.checked)}
            />
            <span>
              Fetch VOS errors automatically
              <span className="block text-xs text-slate-500">
                For new dumps (collected in the last 30 days), and when you open a dump whose errors
                were never fetched. Off: use Fetch in the dump panel.
              </span>
            </span>
          </label>
          <Field
            label="Hours before collection"
            hint="Errors active from this long before the dump was collected until 10 minutes after count as around the collection: they are listed first and given to the agent."
          >
            <select
              className={cx(inputBase, 'w-32 shrink-0')}
              value={s.vosHoursBefore}
              onChange={(e) => set('vosHoursBefore', Number(e.target.value))}
            >
              {[...new Set([0.5, 1, 2, 4, 8, 12, 24, s.vosHoursBefore])]
                .sort((a, b) => a - b)
                .map((h) => (
                  <option key={h} value={h}>
                    {h < 1 ? `${h * 60} minutes` : `${h} hour${h === 1 ? '' : 's'}`}
                  </option>
                ))}
            </select>
          </Field>
        </section>
      </div>
    </div>
  )
}

function CliPathField({
  kind,
  label,
  hint,
  value,
  onChange
}: {
  kind: AgentKind
  label: string
  hint: string
  value: string
  onChange: (v: string) => void
}): React.JSX.Element {
  const [test, setTest] = useState<{ ok: boolean; output: string } | null>(null)
  return (
    <>
      <Field label={label} hint={hint}>
        <div className="flex gap-2">
          <input
            className={cx(inputCls, 'font-mono')}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          <Button
            icon={<Search size={14} />}
            onClick={async () => onChange(await api.detectCli(kind))}
          >
            Detect
          </Button>
          <Button onClick={async () => setTest(await api.testCli(value))}>Test</Button>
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
    </>
  )
}
