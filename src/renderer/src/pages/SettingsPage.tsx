import { Fragment, useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  FolderOpen,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  XCircle
} from 'lucide-react'
import { resolveAgyChoice } from '@dawnlit/agent-harness/models'
import {
  AGENT_LABELS,
  type AgentKind,
  type AgentStatus,
  DEFAULT_PICKS_SERVER,
  type PicksSeasonSetting,
  type PicksTestResult,
  type Settings,
  type VosStatus,
  type VosTestResult
} from '../../../shared/types'
import { Button, Field } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useAgentModels, useSettings } from '../lib/hooks'
import { claudeChoices, effortRequired, effortsFor } from '../lib/constants'

export default function SettingsPage(): React.JSX.Element {
  const loaded = useSettings()
  if (!loaded) return <div className="p-6 text-sm text-gray-500">Loading…</div>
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
  const agy = useAgentModels('agy', agyModelsWanted)
  const agySelection = resolveAgyChoice(s.agyModel, s.agyEffort, agy.models)
  const agyEfforts = effortsFor(agy.models, agySelection.model)
  const agyEffortAdjustable = agyEfforts.length > 0
  const agyLevelRequired = effortRequired(agy.models, agySelection.model)
  // Claude Code lists its models without running a turn, so they are asked for at once
  const claude = useAgentModels('claude', true)
  const claudeModels = claudeChoices(claude.models)
  const claudeEfforts = effortsFor(claude.models, s.model)
  const claudeEffortAdjustable = claudeEfforts.length > 0
  const [vosPassword, setVosPassword] = useState('')
  const [vosStatus, setVosStatus] = useState<VosStatus | null>(null)
  const [vosTest, setVosTest] = useState<VosTestResult | null>(null)
  const [vosTesting, setVosTesting] = useState(false)
  const [picksTest, setPicksTest] = useState<PicksTestResult | null>(null)
  const [picksTesting, setPicksTesting] = useState(false)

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
      effort: claudeEfforts.includes(s.effort) ? s.effort : '',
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
          <span className="text-sm text-green-600">{msg}</span>
          <Button variant="primary" icon={<Save size={15} />} onClick={save}>
            Save
          </Button>
        </div>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-gray-800">Agent</h2>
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
                      ? 'border-brand-500 bg-brand-50 text-brand-700'
                      : 'border-gray-300 text-gray-600 hover:text-gray-800'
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
          <h2 className="text-sm font-semibold text-gray-800">Claude Code</h2>
          <AgentPathField
            kind="claude"
            label="Claude Code CLI"
            hint="Analyses run it headless (claude -p) with your existing login: run `claude` once in a terminal to sign in."
            value={s.claudePath}
            onSaved={(p) => setS((cur) => ({ ...cur, claudePath: p }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Default model"
              hint={
                claude.loading
                  ? 'Loading models from Claude Code…'
                  : claude.error
                    ? `Could not list models: ${claude.error}`
                    : 'The models your Claude login offers.'
              }
            >
              <select
                className={inputCls}
                value={s.model}
                onChange={(e) => {
                  const nextModel = e.target.value
                  const nextEfforts = effortsFor(claude.models, nextModel)
                  setS({
                    ...s,
                    model: nextModel,
                    effort: nextEfforts.includes(s.effort) ? s.effort : ''
                  })
                }}
              >
                <option value="">Claude Code&apos;s configured model</option>
                {claudeModels.map((m) => (
                  <option key={m.id} value={m.id} title={m.description}>
                    {m.label}
                  </option>
                ))}
                {s.model && !claudeModels.some((m) => m.id === s.model) && (
                  <option value={s.model}>{s.model}</option>
                )}
              </select>
            </Field>
            <Field
              label="Default effort"
              hint={!claudeEffortAdjustable ? 'Not adjustable for this model.' : undefined}
            >
              <select
                className={inputCls}
                value={claudeEfforts.includes(s.effort) ? s.effort : ''}
                disabled={!claudeEffortAdjustable}
                onChange={(e) => set('effort', e.target.value)}
              >
                <option value="">
                  {claudeEffortAdjustable ? 'Claude Code default' : 'Not adjustable'}
                </option>
                {claudeEfforts.map((x) => (
                  <option key={x} value={x}>
                    {x}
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
        </section>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-gray-800">Antigravity (agy)</h2>
          <AgentPathField
            kind="agy"
            label="agy CLI"
            hint="Analyses run it headless (agy --print, stream-json) with your existing login: run `agy` once in a terminal to sign in."
            value={s.agyPath}
            onSaved={(p) => setS((cur) => ({ ...cur, agyPath: p }))}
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
                    const nextEfforts = effortsFor(agy.models, nextModel)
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
                {/* a model listed by level has no default one: agy refuses it without a level */}
                {!agyLevelRequired && (
                  <option value="">{agyEffortAdjustable ? 'agy default' : 'Not adjustable'}</option>
                )}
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
          <p className="text-xs text-gray-500">
            Unlike Claude Code, agy also loads your global customizations (~/.gemini/config: skills,
            rules, MCP servers) next to the skills copied into the workspace. agy reports no cost.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-gray-800">Log library</h2>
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
              <span className="block text-xs text-gray-500">
                Off: the folder is indexed where it is (no extra disk space).
              </span>
            </span>
          </label>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-gray-800">VOS (Vehicle Operation Suit)</h2>
            <p className="mt-0.5 text-xs text-gray-500">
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
                      className="text-brand-600 hover:underline"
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
              <span className="flex min-w-0 items-center gap-1.5 text-xs text-gray-600">
                <ShieldCheck size={13} className="shrink-0 text-green-600" />
                <span className="truncate" title={s.vosCertFingerprint}>
                  Trusted certificate {s.vosCertFingerprint.slice(0, 24)}…
                </span>
                <button
                  className="shrink-0 text-brand-600 hover:underline"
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
                vosTest.ok ? 'text-green-600' : 'text-red-600'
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
                  <span className="text-gray-600"> Click Save to keep these settings.</span>
                )}
              </span>
            </div>
          )}
          {vosTest && !vosTest.ok && vosTest.untrustedCert && (
            <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
              <div className="flex items-center gap-2 font-medium text-amber-800">
                <ShieldAlert size={15} />
                {vosTest.untrustedCert.changed ? 'Certificate changed' : 'Untrusted certificate'}
              </div>
              <dl className="grid grid-cols-[90px_1fr] gap-x-3 gap-y-0.5 text-xs selectable">
                <dt className="text-gray-500">Subject</dt>
                <dd className="break-all">{vosTest.untrustedCert.subject || '—'}</dd>
                <dt className="text-gray-500">Issuer</dt>
                <dd className="break-all">{vosTest.untrustedCert.issuer || '—'}</dd>
                <dt className="text-gray-500">Expires</dt>
                <dd>{vosTest.untrustedCert.validTo}</dd>
                <dt className="text-gray-500">Fingerprint</dt>
                <dd className="break-all font-mono">{vosTest.untrustedCert.fingerprint}</dd>
              </dl>
              <p className="text-xs text-gray-600">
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
              <span className="block text-xs text-gray-500">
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
          <Field
            label="Auto refresh"
            hint="How often the VOS errors page reloads its robot list and errors. A time window that ends now moves on with the time; one you moved into the past stays as it is, and an event list you scrolled down waits until you scroll back to the top."
          >
            <select
              className={cx(inputBase, 'w-40 shrink-0')}
              value={s.vosRefreshSeconds}
              onChange={(e) => set('vosRefreshSeconds', Number(e.target.value))}
            >
              {[...new Set([0, 30, 60, 120, 300, 600, s.vosRefreshSeconds])]
                .sort((a, b) => a - b)
                .map((sec) => (
                  <option key={sec} value={sec}>
                    {refreshLabel(sec)}
                  </option>
                ))}
            </select>
          </Field>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-gray-800">Quicktron Picks</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Live inventory, R4 &amp; Quicktron pick counts, open work by order type, Floor screen
              and Big TV views from your Quicktron Picks dashboard server.
            </p>
          </div>
          <Field
            label="Server URL"
            hint="The HTTP address of the Quicktron Picks server (e.g. http://192.168.54.148:7001). Leave empty to hide."
          >
            <div className="flex gap-2">
              <input
                className={cx(inputCls, 'font-mono')}
                placeholder={DEFAULT_PICKS_SERVER}
                value={s.picksServer}
                onChange={(e) => {
                  set('picksServer', e.target.value)
                  setPicksTest(null)
                }}
              />
              {s.picksServer !== DEFAULT_PICKS_SERVER && (
                <Button
                  onClick={() => {
                    set('picksServer', DEFAULT_PICKS_SERVER)
                    setPicksTest(null)
                  }}
                >
                  Default
                </Button>
              )}
            </div>
          </Field>
          <div className="flex items-center gap-3">
            <Button
              disabled={picksTesting || !s.picksServer.trim()}
              icon={picksTesting ? <Loader2 size={14} className="animate-spin" /> : undefined}
              onClick={async () => {
                setPicksTesting(true)
                setPicksTest(null)
                try {
                  setPicksTest(await api.picksTest(s.picksServer))
                } catch (e) {
                  setPicksTest({
                    ok: false,
                    message: e instanceof Error ? e.message : String(e)
                  })
                } finally {
                  setPicksTesting(false)
                }
              }}
            >
              Test connection
            </Button>
          </div>
          {picksTest && (
            <div
              className={cx(
                'flex items-start gap-2 text-sm',
                picksTest.ok ? 'text-green-600' : 'text-red-600'
              )}
            >
              {picksTest.ok ? (
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
              ) : (
                <XCircle size={15} className="mt-0.5 shrink-0" />
              )}
              <span>
                {picksTest.message}
                {picksTest.ok && (
                  <span className="text-gray-600"> Click Save to keep these settings.</span>
                )}
              </span>
            </div>
          )}
          <Field
            label="Floor & TV seasonal theme"
            hint="Follows the server's season by default, or forces Classic, Fall, or Christmas on the Floor and Big TV screens."
          >
            <select
              className={cx(inputBase, 'w-56 shrink-0')}
              value={s.picksSeason}
              onChange={(e) => set('picksSeason', e.target.value as PicksSeasonSetting)}
            >
              <option value="server">Auto (from server)</option>
              <option value="none">Classic (none)</option>
              <option value="fall">Fall 🍂</option>
              <option value="christmas">Christmas 🎄</option>
            </select>
          </Field>
        </section>
      </div>
    </div>
  )
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** "Off", "Every 30 seconds", "Every minute", "Every 5 minutes"… */
function refreshLabel(seconds: number): string {
  if (!(seconds > 0)) return 'Off'
  if (seconds === 60) return 'Every minute'
  return seconds % 60 ? `Every ${seconds} seconds` : `Every ${seconds / 60} minutes`
}

/** The settings that change only the agent's path, saved without the rest of the form. */
const pathPatch = (kind: AgentKind, path: string): Partial<Settings> =>
  kind === 'claude' ? { claudePath: path } : { agyPath: path }

/** What to say about the path: set here, found, being looked for, or nowhere. */
function pathHelp(kind: AgentKind, set: boolean, found: string | null | undefined): string {
  const name = AGENT_LABELS[kind]
  if (set) return `Set here. Save it empty to go back to finding ${name} on this computer.`
  if (found) return `Found on this computer. Edit it only to use another copy of ${name}.`
  if (found === null)
    return `${name} was not found where it installs itself, nor on PATH. Edit it to say where it is.`
  return `Looking for ${name} on this computer…`
}

/**
 * Where an agent's CLI is: the path set here, else the one found on this computer, read-only until
 * Edit. Save stores it at once, apart from the rest of the form. Saved empty, or as the one found, it
 * is not kept, so the CLI goes on being found wherever it moves. Detect goes back to the one found
 * (while editing, it types it in); Test checks the agent again, or the path typed before it is saved.
 */
function AgentPathField({
  kind,
  label,
  hint,
  value,
  onSaved
}: {
  kind: AgentKind
  label: string
  hint: string
  /** The path set in Settings; empty while it is found. */
  value: string
  onSaved: (path: string) => void
}): React.JSX.Element {
  /** Where it is found when no path is set: undefined while looking, null when nowhere. */
  const [found, setFound] = useState<string | null | undefined>(undefined)
  /** What is typed while editing; null while the path is only shown. */
  const [editing, setEditing] = useState<string | null>(null)
  /** The last check of the agent at the path saved, kept with the path it was for. */
  const [checked, setChecked] = useState<{ value: string; status: AgentStatus | null } | null>(null)
  /** A check asked for with Test or Detect, beyond the one each saved path gets. */
  const [rechecking, setRechecking] = useState(false)
  /** What testing a typed path found, kept with the path it was for. */
  const [tested, setTested] = useState<{ path: string; status: AgentStatus } | null>(null)
  const [testing, setTesting] = useState(false)
  /** Why Detect, Test or Save could not do what was asked. */
  const [note, setNote] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const checks = useRef(0)

  /** The agent's version, sign-in and usage at the path saved; only the latest check is kept. */
  const fetchStatus = (): Promise<void> => {
    const mine = ++checks.current
    const forValue = value
    return api.agentStatus(kind).then(
      (s) => {
        if (checks.current === mine) setChecked({ value: forValue, status: s })
      },
      (e) => {
        if (checks.current !== mine) return
        setNote(errorText(e))
        setChecked((c) => ({ value: forValue, status: c?.status ?? null }))
      }
    )
  }
  const check = (): void => {
    setRechecking(true)
    void fetchStatus().finally(() => setRechecking(false))
  }

  // Looked for and checked on opening, and again once a path is saved.
  useEffect(() => {
    void api.agentDetect(kind).then(setFound)
    void fetchStatus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, value])

  const status = checked?.status ?? null
  const checking = rechecking || checked?.value !== value

  const shown = value || found || ''
  const stopEditing = (): void => {
    setEditing(null)
    setTested(null)
  }
  const store = async (path: string): Promise<void> => {
    try {
      const saved = await api.saveSettings(pathPatch(kind, path))
      onSaved(kind === 'claude' ? saved.claudePath : saved.agyPath)
      stopEditing()
    } catch (e) {
      setNote(`Not saved: ${errorText(e)}`)
    }
  }
  const edit = (): void => {
    setNote(null)
    setEditing(shown)
    input.current?.focus()
  }
  const save = (): void => {
    const path = (editing ?? '').trim()
    void store(path === found ? '' : path)
  }

  const detect = async (): Promise<void> => {
    setNote(null)
    const path = await api.agentDetect(kind)
    setFound(path)
    if (!path) setNote(`Not found where ${AGENT_LABELS[kind]} installs itself, nor on PATH.`)
    else if (editing !== null) setEditing(path)
    // saved empty, so it goes on being found; the save checks it again
    else if (value) void store('')
    else check()
  }

  const test = async (): Promise<void> => {
    setNote(null)
    if (editing === null) {
      check()
      return
    }
    const path = editing
    setTesting(true)
    try {
      setTested({ path, status: await api.agentTest(kind, path) })
    } catch (e) {
      setNote(errorText(e))
    } finally {
      setTesting(false)
    }
  }

  // while a typed path is tested, what that found; otherwise the agent as saved
  const trying = editing !== null && (testing || tested?.path === editing)
  const shownStatus = trying ? (tested?.path === editing ? tested.status : null) : status

  return (
    <div className="space-y-2">
      <Field group label={label} hint={`${pathHelp(kind, value !== '', found)} ${hint}`}>
        <div className="flex gap-2">
          <input
            ref={input}
            aria-label={label}
            className={cx(inputCls, 'font-mono', editing === null && 'bg-gray-50 text-gray-700')}
            value={editing ?? shown}
            readOnly={editing === null}
            placeholder={
              editing !== null
                ? 'Empty: found automatically'
                : found === undefined
                  ? 'Looking…'
                  : 'Not found'
            }
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => {
              if (editing === null) return
              if (e.key === 'Enter') save()
              else if (e.key === 'Escape') stopEditing()
            }}
          />
          <Button
            icon={<Search size={14} />}
            title={`Look again where ${AGENT_LABELS[kind]} installs itself, and on PATH`}
            onClick={() => void detect()}
          >
            Detect
          </Button>
          <Button
            title={editing === null ? 'Check it again' : 'Check the path typed, before saving it'}
            disabled={editing === null ? checking : testing}
            onClick={() => void test()}
          >
            {testing ? 'Testing…' : 'Test'}
          </Button>
          {editing === null ? (
            <Button icon={<Pencil size={14} />} onClick={edit}>
              Edit
            </Button>
          ) : (
            <Button variant="primary" icon={<Save size={14} />} onClick={save}>
              Save
            </Button>
          )}
        </div>
      </Field>
      {note && (
        <div className="flex items-center gap-2 text-xs text-red-600">
          <XCircle size={14} />
          {note}
        </div>
      )}
      <AgentStatusLine status={shownStatus} checking={trying ? testing : checking} />
    </div>
  )
}

/** "5:10 PM" today, "Thu 4:00 PM" within the week, "Nov 30" after that. */
function resetLabel(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const now = new Date()
  if (at.toDateString() === now.toDateString()) {
    return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  }
  if (at.getTime() - now.getTime() < 6 * 86_400_000) {
    return at.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  }
  return at.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

/** An agent as its last check found it: version, sign-in, and how much of each plan limit is used. */
function AgentStatusLine({
  status,
  checking
}: {
  status: AgentStatus | null
  checking: boolean
}): React.JSX.Element {
  if (!status) {
    return <div className="text-xs text-gray-500">{checking ? 'Checking…' : 'Not checked.'}</div>
  }
  return (
    <div className="space-y-1.5 text-xs text-gray-600">
      <div className="flex items-baseline gap-2">
        <span
          className={cx(
            'inline-block h-2 w-2 shrink-0 rounded-full',
            status.ready ? 'bg-green-500' : 'bg-amber-500'
          )}
        />
        <span>
          <strong className="font-semibold text-gray-800">
            {status.version ? `${status.name} ${status.version}` : status.name}
          </strong>
          {' — '}
          {status.detail}
          {checking && <span className="text-gray-400"> · checking again…</span>}
        </span>
      </div>
      {status.usage.length > 0 && (
        <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto_minmax(0,7rem)] items-center gap-x-3 gap-y-1 pl-4">
          {status.usage.map((u) => (
            <Fragment key={u.label}>
              <span className="truncate">{u.label}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-gray-200">
                <span
                  className={cx(
                    'block h-full rounded-full',
                    u.percentUsed >= 90
                      ? 'bg-red-500'
                      : u.percentUsed >= 70
                        ? 'bg-amber-500'
                        : 'bg-brand-500'
                  )}
                  style={{ width: `${Math.min(100, u.percentUsed)}%` }}
                />
              </span>
              <span className="tabular-nums">{u.percentUsed}% used</span>
              <span className="truncate text-gray-400">
                {u.resetsAt ? `resets ${resetLabel(u.resetsAt)}` : ''}
              </span>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  )
}
