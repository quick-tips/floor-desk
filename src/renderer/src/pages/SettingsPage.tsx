import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Check,
  Download,
  FolderOpen,
  MapPin,
  Pencil,
  RefreshCw,
  Save,
  Search,
  XCircle
} from 'lucide-react'
import { agyModelChoices, isAgyOrchestrator, resolveAgyChoice } from '@dawnlit/agent-harness/models'
import {
  AGENT_KINDS,
  AGENT_LABELS,
  type AgentKind,
  type AgentStatus,
  type Settings
} from '../../../shared/types'
import { resolveUiLanguage, UI_LANGUAGES } from '../../../shared/i18n'
import { AgentStatusLine } from '../components/AgentStatusLine'
import { AgyRoleFields } from '../components/AgyRoleFields'
import { ModelOptions } from '../components/ModelOptions'
import { PhoneLinkCard } from '../components/PhoneLinkCard'
import { ReportLanguageSelect } from '../components/ReportLanguageSelect'
import { Button, Field, SegmentedControl, SettingsCard, Toggle } from '../components/ui'
import { cx, inputBase, inputCls } from '../lib/cls'
import { api, useAgentModels, useSettings, useUpdateStatus } from '../lib/hooks'
import { claudeChoices, effortRequired, effortsFor } from '../lib/constants'
import { useNav } from '../lib/nav'
import { ipcError } from '../lib/format'
import { dateLocale, t, tl, tp } from '../lib/i18n'

export default function SettingsPage(): React.JSX.Element {
  const loaded = useSettings()
  if (!loaded) return <div className="p-6 text-[13px] text-gray-500">{t('Loading…')}</div>
  return <SettingsForm initial={loaded} />
}

/** How long typing pauses before a text box is saved. */
const TYPING_SAVE_DELAY = 700

/** What the last save did: shown where the Save button was. */
type SaveState = 'idle' | 'saving' | 'saved' | { error: string }

/**
 * Saves Settings as they change: each change is sent as a patch of the settings it changes, at once
 * or, while typing, once the typing pauses. Patches made meanwhile are merged and sent together;
 * whatever is still waiting is sent when the page closes.
 */
function useAutoSave(): {
  save: (patch: Partial<Settings>, delay?: number) => void
  flush: () => void
  state: SaveState
} {
  const pending = useRef<Partial<Settings>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const sent = useRef(0)
  const [state, setState] = useState<SaveState>('idle')

  const flush = useCallback((): void => {
    clearTimeout(timer.current)
    timer.current = undefined
    const patch = pending.current
    if (!Object.keys(patch).length) return
    pending.current = {}
    const mine = ++sent.current
    setState('saving')
    // the main process writes saves in the order sent, so the latest one tells how it went
    api.saveSettings(patch).then(
      () => sent.current === mine && setState('saved'),
      (e) => sent.current === mine && setState({ error: ipcError(e) })
    )
  }, [])

  const save = useCallback(
    (patch: Partial<Settings>, delay = 0): void => {
      pending.current = { ...pending.current, ...patch }
      clearTimeout(timer.current)
      if (delay > 0) timer.current = setTimeout(flush, delay)
      else flush()
    },
    [flush]
  )

  // what is still waiting goes out when the page is left or the window closes
  useEffect(() => {
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [flush])

  // "Saved" shows for a moment, then gives way to the standing note
  useEffect(() => {
    if (state !== 'saved') return
    const id = setTimeout(() => setState('idle'), 2500)
    return () => clearTimeout(id)
  }, [state])

  return { save, flush, state }
}

/** Text typed into a list setting, as the list: split on commas and spaces, or on lines. */
const words = (text: string): string[] =>
  text
    .split(/[,\s]+/)
    .map((x) => x.trim())
    .filter(Boolean)
const lines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean)

function SaveStatus({ state }: { state: SaveState }): React.JSX.Element {
  if (typeof state === 'object')
    return (
      <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-red-600">
        <XCircle size={13} />
        {t('Not saved: {error}', { error: state.error })}
      </span>
    )
  if (state === 'saving') return <span className="text-[12.5px] text-gray-500">{t('Saving…')}</span>
  if (state === 'saved')
    return (
      <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-600">
        <Check size={13} />
        {t('Settings saved')}
      </span>
    )
  return (
    <span className="text-[12.5px] text-gray-400">{t('Changes are saved as you make them')}</span>
  )
}

function SettingsForm({ initial }: { initial: Settings }): React.JSX.Element {
  const { go } = useNav()
  const [s, setS] = useState<Settings>(initial)
  const { save, flush, state: saveState } = useAutoSave()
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
  // Codex lists its models through its app server, without running a turn either
  const codex = useAgentModels('codex', true)
  const codexEfforts = effortsFor(codex.models, s.codexModel)
  const codexEffortAdjustable = codexEfforts.length > 0

  /** Changes settings on the page and saves them: at once, or after `delay` while typing. */
  const change = (patch: Partial<Settings>, delay = 0): void => {
    setS((cur) => ({ ...cur, ...patch }))
    save(patch, delay)
  }
  const set = <K extends keyof Settings>(k: K, v: Settings[K]): void =>
    change({ [k]: v } as Partial<Settings>)

  return (
    <div className="flex h-full flex-col bg-canvas">
      <header className="app-drag sticky top-0 z-10 flex min-h-[52px] items-center gap-3 border-b border-black/[0.08] bg-canvas/85 px-6 py-2.5 backdrop-blur-xl">
        <h1 className="flex-1 text-[16px] font-semibold tracking-[-0.015em] text-gray-900">
          {t('Settings')}
        </h1>
        <SaveStatus state={saveState} />
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 p-6">
          <SettingsCard title={t('General')}>
            <div className="p-4">
              <Field
                label={t('Interface language')}
                hint={t(
                  "FloorDesk's own language: its pages, dialogs and messages. It changes as soon as you pick it. Reports have their own language, under Agent."
                )}
              >
                <select
                  className={cx(inputBase, 'w-64')}
                  value={s.uiLanguage}
                  onChange={(e) => set('uiLanguage', e.target.value)}
                >
                  <option value="">
                    {t('Follow system ({language})', {
                      language:
                        UI_LANGUAGES.find(
                          (l) => l.code === resolveUiLanguage('', api.systemLanguages)
                        )?.label ?? ''
                    })}
                  </option>
                  {UI_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </SettingsCard>

          <SettingsCard title={t('Agent')}>
            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  {t('Run new analyses with')}
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    "Another agent can still be picked in New analysis. Follow-ups use the analysis' own agent: the one it started with, or the one it was continued with."
                  )}
                </div>
              </div>
              <SegmentedControl
                value={s.agent}
                onChange={(k) => {
                  set('agent', k)
                  if (k === 'agy') setAgyModelsWanted(true)
                }}
                options={AGENT_KINDS.map((k) => ({
                  value: k,
                  label: AGENT_LABELS[k]
                }))}
              />
            </div>
            <div className="p-4">
              <Field
                group
                label={t('Default report language')}
                hint={t(
                  'Target language the agent writes report.md in from the start (can be overridden per analysis). Auto follows the prompt and skill.'
                )}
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
                label={t('Extra instructions for every analysis')}
                hint={t(
                  "Appended to the agent's system prompt across all locations, after the robot type and location notes."
                )}
              >
                <textarea
                  className={cx(inputCls, 'h-28 resize-y font-mono text-[12px]')}
                  value={s.extraInstructions}
                  onChange={(e) => change({ extraInstructions: e.target.value }, TYPING_SAVE_DELAY)}
                  onBlur={flush}
                  placeholder={t(
                    'e.g. Always include a table of fault codes with first/last occurrence.\nHighlight any recurring issues from the last 24 hours.'
                  )}
                />
              </Field>
            </div>
          </SettingsCard>

          <SettingsCard title="Claude Code">
            <div className="p-4">
              <AgentPathField
                kind="claude"
                label="Claude Code CLI"
                hint={t(
                  'Analyses run it headless (claude -p) with your existing login: run `claude` once in a terminal to sign in.'
                )}
                value={s.claudePath}
                onSaved={(p) => setS((cur) => ({ ...cur, claudePath: p }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-4 p-4">
              <Field
                label={t('Default model')}
                hint={
                  claude.loading
                    ? t('Loading models from Claude Code…')
                    : claude.error
                      ? t('Could not list models: {error}', { error: claude.error })
                      : t('The models your Claude login offers.')
                }
              >
                <select
                  className={inputCls}
                  value={s.model}
                  onChange={(e) => {
                    const nextModel = e.target.value
                    const nextEfforts = effortsFor(claude.models, nextModel)
                    change({
                      model: nextModel,
                      effort: nextEfforts.includes(s.effort) ? s.effort : ''
                    })
                  }}
                >
                  <option value="">{t("Claude Code's configured model")}</option>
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
                label={t('Default effort')}
                hint={!claudeEffortAdjustable ? t('Not adjustable for this model.') : undefined}
              >
                <select
                  className={inputCls}
                  value={claudeEfforts.includes(s.effort) ? s.effort : ''}
                  disabled={!claudeEffortAdjustable}
                  onChange={(e) => set('effort', e.target.value)}
                >
                  <option value="">
                    {claudeEffortAdjustable ? t('Claude Code default') : t('Not adjustable')}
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
                label={t('Allowed tools')}
                hint={t(
                  'Runs use --permission-mode dontAsk: only these tools work, anything else is refused instead of prompting. The dump folder is added read-only by instruction; the agent works in its own workspace folder.'
                )}
              >
                <input
                  className={cx(inputCls, 'font-mono')}
                  value={toolsText ?? s.allowedTools.join(', ')}
                  onChange={(e) => {
                    setToolsText(e.target.value)
                    change({ allowedTools: words(e.target.value) }, TYPING_SAVE_DELAY)
                  }}
                  onBlur={() => {
                    flush()
                    setToolsText(null)
                  }}
                />
              </Field>
            </div>
          </SettingsCard>

          <SettingsCard title="Antigravity (agy)">
            <div className="p-4">
              <AgentPathField
                kind="agy"
                label="agy CLI"
                hint={t(
                  'Analyses run it headless (agy --print, stream-json) with your existing login: run `agy` once in a terminal to sign in.'
                )}
                value={s.agyPath}
                onSaved={(p) => setS((cur) => ({ ...cur, agyPath: p }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-4 p-4">
              <Field
                label={t('Default model')}
                hint={
                  agy.loading
                    ? t('Loading models from agy…')
                    : agy.error
                      ? t('Could not list models: {error}', { error: agy.error })
                      : t('From `agy models`.')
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
                      change({
                        agyModel: nextModel,
                        agyEffort: nextEfforts.includes(agySelection.effort)
                          ? agySelection.effort
                          : ''
                      })
                    }}
                  >
                    <option value="">{t("agy's configured model")}</option>
                    <ModelOptions models={agyChoices} />
                    {agySelection.model && !agyChoices.some((m) => m.id === agySelection.model) && (
                      <option value={agySelection.model}>{agySelection.model}</option>
                    )}
                  </select>
                  <Button
                    title={t('List the models again')}
                    icon={<RefreshCw size={13} className={cx(agy.loading && 'animate-spin')} />}
                    onClick={() => {
                      setAgyModelsWanted(true)
                      agy.refresh()
                    }}
                  />
                </div>
              </Field>
              <Field
                label={t('Default effort')}
                hint={!agyEffortAdjustable ? t('Not adjustable for this model.') : undefined}
              >
                <select
                  className={inputCls}
                  value={agyEffortAdjustable ? agySelection.effort : ''}
                  disabled={!agyEffortAdjustable}
                  onFocus={() => setAgyModelsWanted(true)}
                  onChange={(e) =>
                    change({ agyModel: agySelection.model, agyEffort: e.target.value })
                  }
                >
                  {/* a model listed by level has no default one: agy refuses it without a level */}
                  {!agyLevelRequired && (
                    <option value="">
                      {agyEffortAdjustable ? t('agy default') : t('Not adjustable')}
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
                    ['agyPlanner', 'planner', tl('Plans the investigation.')],
                    ['agyExecutor', 'executor', tl('Carries out the plan.')]
                  ] as const
                ).map(([key, role, hint]) => (
                  <AgyRoleFields
                    key={key}
                    role={role}
                    hint={t(hint)}
                    value={s[key]}
                    models={agy.models}
                    onChange={(name) => set(key, name)}
                    onFocus={() => setAgyModelsWanted(true)}
                  />
                ))}
                <p className="text-[11.5px] leading-relaxed text-gray-500">
                  {agyOrchestrating
                    ? t('The Orchestrator plans with one model and hands the plan to the other.')
                    : t('Used when an analysis picks the Orchestrator in New analysis.')}{' '}
                  {t(
                    "With both on agy's choice, the pair saved in agy's own /model applies. agy quietly uses its own choice for a model it does not offer in that role (its /model shows which it offers); the same model and level for both runs it as a single agent."
                  )}
                </p>
              </div>
            )}
            <div className="space-y-3 p-4">
              <div className="grid grid-cols-2 gap-4">
                <Field
                  label={t('Allow rules')}
                  hint={t(
                    'agy permission rules, one per line, e.g. command(*) or command(python). Headless runs cannot ask, so actions that need approval are refused.'
                  )}
                >
                  <textarea
                    className={cx(inputCls, 'h-24 resize-y font-mono text-[12px]')}
                    value={agyAllowText ?? s.agyAllow.join('\n')}
                    onChange={(e) => {
                      setAgyAllowText(e.target.value)
                      change({ agyAllow: lines(e.target.value) }, TYPING_SAVE_DELAY)
                    }}
                    onBlur={() => {
                      flush()
                      setAgyAllowText(null)
                    }}
                  />
                </Field>
                <Field
                  label={t('Deny rules')}
                  hint={t('Always refused. Writing into the dump folder is always denied as well.')}
                >
                  <textarea
                    className={cx(inputCls, 'h-24 resize-y font-mono text-[12px]')}
                    value={agyDenyText ?? s.agyDeny.join('\n')}
                    onChange={(e) => {
                      setAgyDenyText(e.target.value)
                      change({ agyDeny: lines(e.target.value) }, TYPING_SAVE_DELAY)
                    }}
                    onBlur={() => {
                      flush()
                      setAgyDenyText(null)
                    }}
                  />
                </Field>
              </div>
              <p className="text-[11.5px] leading-relaxed text-gray-500">
                {t(
                  'Unlike Claude Code, agy also loads your global customizations (~/.gemini/config: skills, rules, MCP servers) next to the skill copied into the workspace. agy reports no cost.'
                )}
              </p>
            </div>
          </SettingsCard>

          <SettingsCard title="Codex">
            <div className="p-4">
              <AgentPathField
                kind="codex"
                label="Codex CLI"
                hint={t(
                  'Analyses run it headless (codex exec --json) with your existing login: run `codex login` once in a terminal to sign in.'
                )}
                value={s.codexPath}
                onSaved={(p) => setS((cur) => ({ ...cur, codexPath: p }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-4 p-4">
              <Field
                label={t('Default model')}
                hint={
                  codex.loading
                    ? t('Loading models from Codex…')
                    : codex.error
                      ? t('Could not list models: {error}', { error: codex.error })
                      : t('The models your Codex sign-in offers.')
                }
              >
                <select
                  className={inputCls}
                  value={s.codexModel}
                  onChange={(e) => {
                    const nextModel = e.target.value
                    const nextEfforts = effortsFor(codex.models, nextModel)
                    change({
                      codexModel: nextModel,
                      codexEffort: nextEfforts.includes(s.codexEffort) ? s.codexEffort : ''
                    })
                  }}
                >
                  <option value="">{t("Codex's default model")}</option>
                  {codex.models.map((m) => (
                    <option key={m.id} value={m.id} title={m.description}>
                      {m.label}
                    </option>
                  ))}
                  {s.codexModel && !codex.models.some((m) => m.id === s.codexModel) && (
                    <option value={s.codexModel}>{s.codexModel}</option>
                  )}
                </select>
              </Field>
              <Field
                label={t('Default effort')}
                hint={!codexEffortAdjustable ? t('Not adjustable for this model.') : undefined}
              >
                <select
                  className={inputCls}
                  value={codexEfforts.includes(s.codexEffort) ? s.codexEffort : ''}
                  disabled={!codexEffortAdjustable}
                  onChange={(e) => set('codexEffort', e.target.value)}
                >
                  <option value="">
                    {codexEffortAdjustable ? t('Codex default') : t('Not adjustable')}
                  </option>
                  {codexEfforts.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="p-4">
              <p className="text-[11.5px] leading-relaxed text-gray-500">
                {t(
                  "Runs use Codex's workspace-write sandbox and never ask for approval: commands can write only in the analysis' workspace (and the temp folder), so the dump stays as it is, and they have no network. The app's own tools are approved for it. Your ~/.codex/config.toml is not loaded (its MCP servers, plugins and default model), except the Windows sandbox it sets up. Codex reports no cost."
                )}
              </p>
            </div>
          </SettingsCard>

          <SettingsCard
            title={t('Log library')}
            description={t(
              'Each location has its own library folder configured on the Locations page.'
            )}
            action={
              <Button
                size="sm"
                icon={<MapPin size={12} />}
                onClick={() => go({ page: 'locations' })}
              >
                {t('Manage locations')}
              </Button>
            }
          >
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  {t("Copy dump folders into the location's library on import")}
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    'When off, folders added by drag & drop or browse are indexed in place with no extra disk space.'
                  )}
                </div>
              </div>
              <Toggle
                checked={s.copyOnImport}
                onChange={(v) => set('copyOnImport', v)}
                ariaLabel={t('Copy dump folders into library on import')}
              />
            </div>
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-gray-900">
                    {t('Move imported archives to a backup folder')}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-gray-500">
                    {t(
                      'Once a .tar.gz / .7z / .zip archive is extracted into a library, it is moved out of Downloads (or wherever it was added from) into this folder. When off, archives stay where they are.'
                    )}
                  </div>
                </div>
                <Toggle
                  checked={s.backupArchives}
                  onChange={(v) => set('backupArchives', v)}
                  ariaLabel={t('Move imported archives to a backup folder')}
                />
              </div>
              {s.backupArchives && (
                <div className="flex gap-2">
                  <input
                    className={cx(inputCls, 'font-mono text-[12px]')}
                    placeholder={t('archive-backups in the app data directory')}
                    value={s.archiveBackupDir}
                    onChange={(e) => {
                      const dir = e.target.value
                      setS((cur) => ({ ...cur, archiveBackupDir: dir }))
                      save({ archiveBackupDir: dir.trim() }, TYPING_SAVE_DELAY)
                    }}
                    onBlur={flush}
                    aria-label={t('Backup folder for imported archives')}
                  />
                  <Button
                    onClick={async () => {
                      const p = await api.pickFolder(
                        t('Choose the backup folder for imported archives')
                      )
                      if (p) set('archiveBackupDir', p.trim())
                    }}
                  >
                    {t('Browse')}
                  </Button>
                  {s.archiveBackupDir.trim() && (
                    <Button
                      variant="ghost"
                      icon={<FolderOpen size={14} />}
                      title={t('Open the backup folder')}
                      onClick={() => api.openPath(s.archiveBackupDir.trim())}
                    />
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">{t('Export format')}</div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    "What a dump's Export saves it as. .tar.gz, the format VOS downloads logs in, is packed in seconds (2.5 GB in about 15 s). .7z comes out a little smaller but takes minutes on a large dump."
                  )}
                </div>
              </div>
              <SegmentedControl
                value={s.exportFormat}
                onChange={(v) => set('exportFormat', v)}
                ariaLabel={t('Export format')}
                options={[
                  { value: 'tar.gz', label: '.tar.gz' },
                  { value: '7z', label: '.7z' }
                ]}
              />
            </div>
          </SettingsCard>

          <SettingsCard
            title={t('VOS (Vehicle Operation Suit)')}
            description={t(
              'VOS servers, credentials and trusted certificates are configured per location. These options apply to all locations.'
            )}
            action={
              <Button
                size="sm"
                icon={<MapPin size={12} />}
                onClick={() => go({ page: 'locations' })}
              >
                {t('Manage locations')}
              </Button>
            }
          >
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  {t('Fetch VOS errors automatically')}
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    'For new dumps (collected in the last 30 days), and when you open a dump whose errors were never fetched. Off: use Fetch in the dump panel.'
                  )}
                </div>
              </div>
              <Toggle
                checked={s.vosAutoFetch}
                onChange={(v) => set('vosAutoFetch', v)}
                ariaLabel={t('Fetch VOS errors automatically')}
              />
            </div>
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  {t('Follow the VOS app to other sites')}
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    'When the VOS app on this computer signs in to a VOS server, its project code tells which site it is: a site visited before is offered to switch to, a new one to add as a location, named after its VOS project.'
                  )}
                </div>
              </div>
              <Toggle
                checked={s.vosAppPrompts}
                onChange={(v) => set('vosAppPrompts', v)}
                ariaLabel={t('Follow the VOS app to other sites')}
              />
            </div>
            <div className="flex items-center justify-between gap-4 p-4 pl-8">
              <div className="min-w-0 flex-1">
                <div
                  className={cx(
                    'text-[13px] font-medium',
                    s.vosAppPrompts ? 'text-gray-900' : 'text-gray-400'
                  )}
                >
                  {t('Switch without asking')}
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    'Switch to the location whose VOS server the VOS app signed in to, then say so, with a button to go back. New sites are still asked about.'
                  )}
                </div>
              </div>
              <Toggle
                checked={s.vosAppAutoSwitch}
                disabled={!s.vosAppPrompts}
                onChange={(v) => set('vosAppAutoSwitch', v)}
                ariaLabel={t('Switch without asking')}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">
                  {t('Hours before collection')}
                </div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    'Errors active from this long before the dump was collected until 10 minutes after count as around the collection: they are listed first and given to the agent.'
                  )}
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
                      {h < 1 ? t('{n} minutes', { n: h * 60 }) : tp(h, '{n} hour', '{n} hours')}
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">{t('Auto refresh')}</div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    'How often the VOS errors page reloads its robot list and errors. Live windows advance with time; scrolled lists pause until you scroll back to the top.'
                  )}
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

          <PhoneLinkCard />

          <UpdatesCard nightly={s.nightlyUpdates} onNightly={(v) => set('nightlyUpdates', v)} />

          <SettingsCard title={t('Advanced')}>
            <div className="flex items-center justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gray-900">{t('Developer tools')}</div>
                <div className="mt-0.5 text-[11.5px] text-gray-500">
                  {t(
                    "Lets F12 or Ctrl+Shift+I open Chromium's Developer Tools, for debugging the app. Turning it off closes them if they are open."
                  )}
                </div>
              </div>
              <Toggle
                checked={s.devTools}
                onChange={(v) => set('devTools', v)}
                ariaLabel={t('Enable developer tools')}
              />
            </div>
          </SettingsCard>
        </div>
      </div>
    </div>
  )
}

/**
 * The app's version and its own update: where it stands, Check now, Restart to update, and whether
 * it updates to nightly builds too.
 */
function UpdatesCard({
  nightly,
  onNightly
}: {
  nightly: boolean
  onNightly: (on: boolean) => void
}): React.JSX.Element | null {
  const u = useUpdateStatus()
  if (!u) return null
  const checked = u.checkedAt
    ? ` · ${t('checked {date}', { date: new Date(u.checkedAt).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }) })}`
    : ''
  const line = ((): string => {
    switch (u.state) {
      case 'off':
        return u.detail ?? t('This copy does not update itself.')
      case 'idle':
        return t('Not checked yet.')
      case 'checking':
        return t('Checking for updates…')
      case 'current':
        return `${t('Up to date')}${checked}`
      case 'downloading':
        return t('Downloading {version}… {percent}%', {
          version: u.newVersion ?? '',
          percent: u.percent ?? 0
        })
      case 'ready':
        return t(
          '{version} is downloaded: it installs when you close the app, or now with Restart to update.',
          { version: u.newVersion ?? '' }
        )
      case 'error':
        return `${t('Could not update: {detail}', { detail: u.detail ?? '' })}${checked}`
    }
  })()
  return (
    <SettingsCard title={t('Updates')}>
      <div className="flex items-center justify-between gap-4 p-4">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-gray-900">FloorDesk {u.version}</div>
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
            {t('Restart to update')}
          </Button>
        ) : (
          u.state !== 'off' && (
            <Button
              size="sm"
              icon={<RefreshCw size={13} />}
              disabled={u.state === 'checking' || u.state === 'downloading'}
              onClick={() => void api.checkForUpdates()}
            >
              {t('Check now')}
            </Button>
          )
        )}
      </div>
      {u.state !== 'off' && (
        <div className="flex items-center justify-between gap-4 p-4">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-gray-900">{t('Nightly builds')}</div>
            <div className="mt-0.5 text-[11.5px] text-gray-500">
              {t(
                'Update to each nightly build of master too: the newest changes, less tested. Releases still come when newer. Off: releases only, and a nightly already installed stays until the next release.'
              )}
            </div>
          </div>
          <Toggle checked={nightly} onChange={onNightly} ariaLabel={t('Nightly builds')} />
        </div>
      )}
    </SettingsCard>
  )
}

/** "Off", "Every 30 seconds", "Every minute", "Every 5 minutes"… */
function refreshLabel(seconds: number): string {
  if (!(seconds > 0)) return t('Off')
  if (seconds === 60) return t('Every minute')
  return seconds % 60
    ? t('Every {n} seconds', { n: seconds })
    : t('Every {n} minutes', { n: seconds / 60 })
}

/** The setting that holds each agent's path. */
const PATH_SETTING = {
  claude: 'claudePath',
  agy: 'agyPath',
  codex: 'codexPath'
} as const satisfies Record<AgentKind, keyof Settings>

/** The settings that change only the agent's path, saved without the rest of the form. */
const pathPatch = (kind: AgentKind, path: string): Partial<Settings> => ({
  [PATH_SETTING[kind]]: path
})

/** What to say about the path: set here, found, being looked for, or nowhere. */
function pathHelp(kind: AgentKind, set: boolean, found: string | null | undefined): string {
  const name = AGENT_LABELS[kind]
  if (set)
    return t('Set here. Save it empty to go back to finding {name} on this computer.', { name })
  if (found)
    return t('Found on this computer. Edit it only to use another copy of {name}.', { name })
  if (found === null)
    return t(
      '{name} was not found where it installs itself, nor on PATH. Edit it to say where it is.',
      { name }
    )
  return t('Looking for {name} on this computer…', { name })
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
        setNote(ipcError(e))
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
      onSaved(saved[PATH_SETTING[kind]])
      stopEditing()
    } catch (e) {
      setNote(t('Not saved: {error}', { error: ipcError(e) }))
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
    if (!path) {
      setNote(
        t('Not found where {name} installs itself, nor on PATH.', { name: AGENT_LABELS[kind] })
      )
    } else if (editing !== null) setEditing(path)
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
      setNote(ipcError(e))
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
                ? t('Empty: found automatically')
                : found === undefined
                  ? t('Looking…')
                  : t('Not found')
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
            title={t('Look again where {name} installs itself, and on PATH', {
              name: AGENT_LABELS[kind]
            })}
            onClick={() => void detect()}
          >
            {t('Detect')}
          </Button>
          <Button
            title={
              editing === null ? t('Check it again') : t('Check the path typed, before saving it')
            }
            disabled={editing === null ? checking : testing}
            onClick={() => void test()}
          >
            {testing ? t('Testing…') : t('Test')}
          </Button>
          {editing === null ? (
            <Button icon={<Pencil size={13} />} onClick={edit}>
              {t('Edit')}
            </Button>
          ) : (
            <Button variant="primary" icon={<Save size={13} />} onClick={save}>
              {t('Save')}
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
