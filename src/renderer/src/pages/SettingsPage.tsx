import { Fragment, useEffect, useRef, useState } from 'react'
import { Download, MapPin, Pencil, RefreshCw, Save, Search, XCircle } from 'lucide-react'
import {
  agyModelChoices,
  agyRoleName,
  isAgyOrchestrator,
  resolveAgyChoice,
  splitAgyRoleName
} from '@dawnlit/agent-harness/models'
import {
  AGENT_LABELS,
  type AgentKind,
  type AgentModel,
  type AgentStatus,
  normalizeReportLanguage,
  type PicksSeasonSetting,
  type Settings
} from '../../../shared/types'
import { ReportLanguageSelect } from '../components/ReportLanguageSelect'
import { Button, Field, SegmentedControl, SettingsCard, Toggle } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useAgentModels, useSettings, useUpdateStatus } from '../lib/hooks'
import { claudeChoices, effortRequired, effortsFor } from '../lib/constants'
import { useNav } from '../lib/nav'

export default function SettingsPage(): React.JSX.Element {
  const loaded = useSettings()
  if (!loaded) return <div className="p-6 text-[13px] text-gray-500">Loading…</div>
  return <SettingsForm initial={loaded} />
}

function SettingsForm({ initial }: { initial: Settings }): React.JSX.Element {
  const { go } = useNav()
  const [s, setS] = useState<Settings>(initial)
  const [msg, setMsg] = useState('')
  const [toolsText, setToolsText] = useState<string | null>(null)
  const [agyAllowText, setAgyAllowText] = useState<string | null>(null)
  const [agyDenyText, setAgyDenyText] = useState<string | null>(null)
  // `agy models` asks the server: list them once agy is the default, a model is set (an
  // Orchestrator's two are shown as model and effort, which needs the list), or a list is opened
  const [agyModelsWanted, setAgyModelsWanted] = useState(
    initial.agent === 'agy' ||
      !!initial.agyModel ||
      !!initial.agyEffort ||
      !!initial.agyPlanner ||
      !!initial.agyExecutor
  )
  const agy = useAgentModels('agy', agyModelsWanted)
  const agySelection = resolveAgyChoice(s.agyModel, s.agyEffort, agy.models)
  const agyEfforts = effortsFor(agy.models, agySelection.model)
  const agyEffortAdjustable = agyEfforts.length > 0
  const agyLevelRequired = effortRequired(agy.models, agySelection.model)
  // agy's Orchestrators as one "Orchestrator", as its /model shows them: the planner set decides
  const agyChoices = agyModelChoices(agy.models, agySelection.model)
  const agyOrchestrating = isAgyOrchestrator(agySelection.model)
  // Claude Code lists its models without running a turn, so they are asked for at once
  const claude = useAgentModels('claude', true)
  const claudeModels = claudeChoices(claude.models)
  const claudeEfforts = effortsFor(claude.models, s.model)
  const claudeEffortAdjustable = claudeEfforts.length > 0

  const set = <K extends keyof Settings>(k: K, v: Settings[K]): void => setS({ ...s, [k]: v })

  const save = async (): Promise<void> => {
    const lines = (text: string | null, current: string[]): string[] =>
      (text ?? current.join('\n'))
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean)
    const patch: Partial<Settings> = {
      agent: s.agent,
      claudePath: s.claudePath,
      model: s.model,
      effort: claudeEfforts.includes(s.effort) ? s.effort : '',
      allowedTools: (toolsText ?? s.allowedTools.join(', '))
        .split(/[,\s]+/)
        .map((x) => x.trim())
        .filter(Boolean),
      reportLanguage: normalizeReportLanguage(s.reportLanguage),
      extraInstructions: s.extraInstructions,
      copyOnImport: s.copyOnImport,
      agyPath: s.agyPath,
      agyModel: agySelection.model,
      agyEffort: agyEffortAdjustable ? agySelection.effort : '',
      agyPlanner: s.agyPlanner,
      agyExecutor: s.agyExecutor,
      agyAllow: lines(agyAllowText, s.agyAllow),
      agyDeny: lines(agyDenyText, s.agyDeny),
      vosAutoFetch: s.vosAutoFetch,
      vosHoursBefore: s.vosHoursBefore,
      vosRefreshSeconds: s.vosRefreshSeconds,
      picksSeason: s.picksSeason,
      devTools: s.devTools
    }
    const r = await api.saveSettings(patch)
    setS(r)
    setToolsText(null)
    setAgyAllowText(null)
    setAgyDenyText(null)
    setMsg('Settings saved')
    setTimeout(() => setMsg(''), 4000)
  }

  return (
    <div className="flex h-full flex-col bg-canvas">
      <header className="app-drag sticky top-0 z-10 flex min-h-[52px] items-center gap-3 border-b border-black/[0.08] bg-canvas/85 px-6 py-2.5 backdrop-blur-xl">
        <h1 className="flex-1 text-[16px] font-semibold tracking-[-0.015em] text-gray-900">
          Settings
        </h1>
        {msg && <span className="text-[12.5px] font-medium text-emerald-600">{msg}</span>}
        <Button size="sm" variant="primary" icon={<Save size={13} />} onClick={save}>
          Save
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 p-6">
          <SettingsCard title="Agent">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">Run new analyses with</div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  The other agent can still be picked in New analysis. Follow-ups use the agent the
                  analysis started with.
                </div>
              </div>
              <SegmentedControl
                value={s.agent}
                onChange={(k) => {
                  set('agent', k)
                  if (k === 'agy') setAgyModelsWanted(true)
                }}
                options={(Object.keys(AGENT_LABELS) as AgentKind[]).map((k) => ({
                  value: k,
                  label: AGENT_LABELS[k]
                }))}
              />
            </div>
            <div className="p-4">
              <Field
                group
                label="Default report language"
                hint="Target language the agent writes report.md in from the start (can be overridden per analysis). Auto follows the prompt and skill."
              >
                <ReportLanguageSelect
                  value={s.reportLanguage}
                  onChange={(v) => set('reportLanguage', v)}
                  className="w-64"
                />
              </Field>
            </div>
            <div className="p-4">
              <Field
                label="Extra instructions for every analysis"
                hint="Appended to the agent's system prompt across all locations, after the robot type and location notes."
              >
                <textarea
                  className={cx(inputCls, 'h-28 resize-y font-mono text-[12px]')}
                  value={s.extraInstructions}
                  onChange={(e) => set('extraInstructions', e.target.value)}
                  placeholder={
                    'e.g. Always include a table of fault codes with first/last occurrence.\nHighlight any recurring issues from the last 24 hours.'
                  }
                />
              </Field>
            </div>
          </SettingsCard>

          <SettingsCard title="Claude Code">
            <div className="p-4">
              <AgentPathField
                kind="claude"
                label="Claude Code CLI"
                hint="Analyses run it headless (claude -p) with your existing login: run `claude` once in a terminal to sign in."
                value={s.claudePath}
                onSaved={(p) => setS((cur) => ({ ...cur, claudePath: p }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-4 p-4">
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
            <div className="p-4">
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
            </div>
          </SettingsCard>

          <SettingsCard title="Antigravity (agy)">
            <div className="p-4">
              <AgentPathField
                kind="agy"
                label="agy CLI"
                hint="Analyses run it headless (agy --print, stream-json) with your existing login: run `agy` once in a terminal to sign in."
                value={s.agyPath}
                onSaved={(p) => setS((cur) => ({ ...cur, agyPath: p }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-4 p-4">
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
                    {agyChoices.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                    {agySelection.model && !agyChoices.some((m) => m.id === agySelection.model) && (
                      <option value={agySelection.model}>{agySelection.model}</option>
                    )}
                  </select>
                  <Button
                    title="List the models again"
                    icon={<RefreshCw size={13} className={cx(agy.loading && 'animate-spin')} />}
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
                    <option value="">
                      {agyEffortAdjustable ? 'agy default' : 'Not adjustable'}
                    </option>
                  )}
                  {agyEfforts.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {/* chosen once the Orchestrator is; kept in view while either is set */}
            {(agyOrchestrating || s.agyPlanner || s.agyExecutor) && (
              <div className="space-y-3 p-4">
                {(
                  [
                    ['agyPlanner', 'planner', 'Plans the investigation.'],
                    ['agyExecutor', 'executor', 'Carries out the plan.']
                  ] as const
                ).map(([key, role, hint]) => (
                  <AgyRoleFields
                    key={key}
                    role={role}
                    hint={hint}
                    value={s[key]}
                    models={agy.models}
                    onChange={(name) => set(key, name)}
                    onFocus={() => setAgyModelsWanted(true)}
                  />
                ))}
                <p className="text-[11.5px] leading-relaxed text-gray-500">
                  {agyOrchestrating
                    ? 'The Orchestrator plans with one model and hands the plan to the other.'
                    : 'Used when an analysis picks the Orchestrator in New analysis.'}{' '}
                  With both on agy&apos;s choice, the pair saved in agy&apos;s own /model applies.
                  agy quietly uses its own choice for a model it does not offer in that role (its
                  /model shows which it offers); the same model and level for both runs it as a
                  single agent.
                </p>
              </div>
            )}
            <div className="space-y-3 p-4">
              <div className="grid grid-cols-2 gap-4">
                <Field
                  label="Allow rules"
                  hint="agy permission rules, one per line, e.g. command(*) or command(python). Headless runs cannot ask, so actions that need approval are refused."
                >
                  <textarea
                    className={cx(inputCls, 'h-24 resize-y font-mono text-[12px]')}
                    value={agyAllowText ?? s.agyAllow.join('\n')}
                    onChange={(e) => setAgyAllowText(e.target.value)}
                  />
                </Field>
                <Field
                  label="Deny rules"
                  hint="Always refused. Writing into the dump folder is always denied as well."
                >
                  <textarea
                    className={cx(inputCls, 'h-24 resize-y font-mono text-[12px]')}
                    value={agyDenyText ?? s.agyDeny.join('\n')}
                    onChange={(e) => setAgyDenyText(e.target.value)}
                  />
                </Field>
              </div>
              <p className="text-[11.5px] leading-relaxed text-gray-500">
                Unlike Claude Code, agy also loads your global customizations (~/.gemini/config:
                skills, rules, MCP servers) next to the skill copied into the workspace. agy reports
                no cost.
              </p>
            </div>
          </SettingsCard>

          <SettingsCard
            title="Log library"
            description="Each location has its own library folder configured on the Locations page."
            action={
              <Button
                size="sm"
                icon={<MapPin size={12} />}
                onClick={() => go({ page: 'locations' })}
              >
                Manage locations
              </Button>
            }
          >
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  Copy dump folders into the location&apos;s library on import
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  When off, folders added by drag &amp; drop or browse are indexed in place with no
                  extra disk space.
                </div>
              </div>
              <Toggle
                checked={s.copyOnImport}
                onChange={(v) => set('copyOnImport', v)}
                ariaLabel="Copy dump folders into library on import"
              />
            </div>
          </SettingsCard>

          <SettingsCard
            title="VOS (Vehicle Operation Suit)"
            description="VOS servers, credentials and trusted certificates are configured per location. These options apply to all locations."
            action={
              <Button
                size="sm"
                icon={<MapPin size={12} />}
                onClick={() => go({ page: 'locations' })}
              >
                Manage locations
              </Button>
            }
          >
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  Fetch VOS errors automatically
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  For new dumps (collected in the last 30 days), and when you open a dump whose
                  errors were never fetched. Off: use Fetch in the dump panel.
                </div>
              </div>
              <Toggle
                checked={s.vosAutoFetch}
                onChange={(v) => set('vosAutoFetch', v)}
                ariaLabel="Fetch VOS errors automatically"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">Hours before collection</div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  Errors active from this long before the dump was collected until 10 minutes after
                  count as around the collection: they are listed first and given to the agent.
                </div>
              </div>
              <select
                className={cx(inputBase, 'w-36 shrink-0')}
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
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">Auto refresh</div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  How often the VOS errors page reloads its robot list and errors. Live windows
                  advance with time; scrolled lists pause until you scroll back to the top.
                </div>
              </div>
              <select
                className={cx(inputBase, 'w-44 shrink-0')}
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
            </div>
          </SettingsCard>

          <SettingsCard
            title="Quicktron Picks"
            description="Picks dashboard server URLs are configured per location."
            action={
              <Button
                size="sm"
                icon={<MapPin size={12} />}
                onClick={() => go({ page: 'locations' })}
              >
                Manage locations
              </Button>
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  Floor &amp; TV seasonal theme
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  Follows the server&apos;s season by default, or forces Classic, Fall, or Christmas
                  on the Floor and Big TV screens.
                </div>
              </div>
              <select
                className={cx(inputBase, 'w-52 shrink-0')}
                value={s.picksSeason}
                onChange={(e) => set('picksSeason', e.target.value as PicksSeasonSetting)}
              >
                <option value="server">Auto (from server)</option>
                <option value="none">Classic (none)</option>
                <option value="fall">Fall 🍂</option>
                <option value="christmas">Christmas 🎄</option>
              </select>
            </div>
          </SettingsCard>

          <UpdatesCard />

          <SettingsCard title="Advanced">
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">Developer tools</div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  Lets F12 or Ctrl+Shift+I open Chromium&apos;s Developer Tools, for debugging the
                  app. Turning it off closes them if they are open.
                </div>
              </div>
              <Toggle
                checked={s.devTools}
                onChange={(v) => set('devTools', v)}
                ariaLabel="Enable developer tools"
              />
            </div>
          </SettingsCard>
        </div>
      </div>
    </div>
  )
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** The app's version and its own update: where it stands, Check now, Restart to update. */
function UpdatesCard(): React.JSX.Element | null {
  const u = useUpdateStatus()
  if (!u) return null
  const checked = u.checkedAt
    ? ` · checked ${new Date(u.checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
    : ''
  const line = ((): string => {
    switch (u.state) {
      case 'off':
        return u.detail ?? 'This copy does not update itself.'
      case 'idle':
        return 'Not checked yet.'
      case 'checking':
        return 'Checking for updates…'
      case 'current':
        return `Up to date${checked}`
      case 'downloading':
        return `Downloading ${u.newVersion}… ${u.percent ?? 0}%`
      case 'ready':
        return `${u.newVersion} is downloaded: it installs when you close the app, or now with Restart to update.`
      case 'error':
        return `Could not update: ${u.detail}${checked}`
    }
  })()
  return (
    <SettingsCard title="Updates">
      <div className="flex items-center justify-between gap-4 p-4">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-gray-900">
            Robot Log Analyzer {u.version}
          </div>
          <div
            className={cx(
              'mt-0.5 text-[11.5px]',
              u.state === 'error' ? 'text-amber-700' : 'text-gray-500'
            )}
          >
            {line}
          </div>
        </div>
        {u.state === 'ready' ? (
          <Button
            size="sm"
            variant="primary"
            icon={<Download size={13} />}
            onClick={() => void api.installUpdate()}
          >
            Restart to update
          </Button>
        ) : (
          u.state !== 'off' && (
            <Button
              size="sm"
              icon={<RefreshCw size={13} />}
              disabled={u.state === 'checking' || u.state === 'downloading'}
              onClick={() => void api.checkForUpdates()}
            >
              Check now
            </Button>
          )
        )}
      </div>
    </SettingsCard>
  )
}

/** "Off", "Every 30 seconds", "Every minute", "Every 5 minutes"… */
function refreshLabel(seconds: number): string {
  if (!(seconds > 0)) return 'Off'
  if (seconds === 60) return 'Every minute'
  return seconds % 60 ? `Every ${seconds} seconds` : `Every ${seconds / 60} minutes`
}

/**
 * One of an agy Orchestrator's two models, its model and effort chosen apart as agy's /model does.
 * Saved as agy's name for the two ("Gemini 4 Carbon (High)"), which is what agy reads: a new model
 * keeps the effort when it takes it, else gets the one /model would.
 */
function AgyRoleFields({
  role,
  hint,
  value,
  models,
  onChange,
  onFocus
}: {
  role: 'planner' | 'executor'
  hint: string
  /** agy's name for the model and level; empty for agy's choice. */
  value: string
  models: AgentModel[]
  onChange: (name: string) => void
  onFocus: () => void
}): React.JSX.Element {
  const offered = models.filter((m) => !isAgyOrchestrator(m.id))
  const choice = splitAgyRoleName(models, value)
  // a name no listed model goes by (or the list not in yet): shown as it is, until another is picked
  const unlisted = value !== '' && !choice
  const efforts = offered.find((m) => m.id === choice?.model)?.efforts ?? []
  const Role = role === 'planner' ? 'Planner' : 'Executor'
  return (
    <div className="grid grid-cols-2 gap-4">
      <Field label={`Orchestrator ${role}`} hint={hint}>
        <select
          className={inputCls}
          value={unlisted ? value : (choice?.model ?? '')}
          onFocus={onFocus}
          onChange={(e) => {
            const id = e.target.value
            if (unlisted && id === value) return
            onChange(id ? agyRoleName(models, id, choice?.effort) : '')
          }}
        >
          <option value="">agy&apos;s choice</option>
          {offered.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          {unlisted && <option value={value}>{value}</option>}
        </select>
      </Field>
      <Field
        label={`${Role} effort`}
        hint={choice && efforts.length === 0 ? 'Not adjustable for this model.' : undefined}
      >
        <select
          className={inputCls}
          value={choice?.effort ?? ''}
          disabled={efforts.length === 0}
          onFocus={onFocus}
          onChange={(e) => choice && onChange(agyRoleName(models, choice.model, e.target.value))}
        >
          {/* a leveled model is named with its level, so it has no default one */}
          {efforts.length === 0 && (
            <option value="">
              {choice ? 'Not adjustable' : unlisted ? 'As named' : "agy's choice"}
            </option>
          )}
          {efforts.map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
      </Field>
    </div>
  )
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
    <div className="space-y-2.5">
      <Field group label={label} hint={`${pathHelp(kind, value !== '', found)} ${hint}`}>
        <div className="flex gap-2">
          <input
            ref={input}
            aria-label={label}
            className={cx(
              inputCls,
              'font-mono text-[12px]',
              editing === null && 'bg-canvas/70 text-gray-700'
            )}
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
            icon={<Search size={13} />}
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
            <Button icon={<Pencil size={13} />} onClick={edit}>
              Edit
            </Button>
          ) : (
            <Button variant="primary" icon={<Save size={13} />} onClick={save}>
              Save
            </Button>
          )}
        </div>
      </Field>
      {note && (
        <div className="flex items-center gap-2 text-[12px] text-red-600">
          <XCircle size={13} />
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
    return (
      <div className="text-[12px] text-gray-400">{checking ? 'Checking…' : 'Not checked.'}</div>
    )
  }
  return (
    <div className="space-y-2 rounded-[9px] bg-canvas/75 p-3 text-[12px] text-gray-600">
      <div className="flex items-baseline gap-2">
        <span
          className={cx(
            'inline-block h-2 w-2 shrink-0 rounded-full',
            status.ready ? 'bg-emerald-500' : 'bg-amber-500'
          )}
        />
        <span>
          <strong className="font-semibold text-gray-900">
            {status.version ? `${status.name} ${status.version}` : status.name}
          </strong>
          {' — '}
          {status.detail}
          {checking && <span className="text-gray-400"> · checking again…</span>}
        </span>
      </div>
      {status.usage.length > 0 && (
        <div className="grid grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto_minmax(0,7rem)] items-center gap-x-3 gap-y-1.5 pl-4">
          {status.usage.map((u) => (
            <Fragment key={u.label}>
              <span className="truncate text-gray-700">{u.label}</span>
              <span className="h-1.5 overflow-hidden rounded-full bg-black/[0.08]">
                <span
                  className={cx(
                    'block h-full rounded-full transition-all',
                    u.percentUsed >= 90
                      ? 'bg-red-500'
                      : u.percentUsed >= 70
                        ? 'bg-amber-500'
                        : 'bg-brand-500'
                  )}
                  style={{ width: `${Math.min(100, u.percentUsed)}%` }}
                />
              </span>
              <span className="font-medium text-gray-700 tabular-nums">{u.percentUsed}% used</span>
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
