import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Download,
  FileText,
  Languages,
  Loader2,
  RefreshCw,
  Square,
  Trash2
} from 'lucide-react'
import {
  AGENT_LABELS,
  agentKindOf,
  type AnalysisMeta,
  REPORT_LANGUAGES,
  type ReportLanguage,
  reportLanguageOptionText,
  type ReportTranslations,
  resolveReportLanguage,
  type TranslationEvent
} from '../../../shared/types'
import { Markdown } from './Markdown'
import { Button, Empty } from './ui'
import { cx, inputBase } from '../lib/cls'
import { api } from '../lib/hooks'
import { usePrompt } from '../lib/prompt'
import { ipcError, timeAgo } from '../lib/format'
import { t, tj } from '../lib/i18n'

/** The language last picked for reading reports; opened first when an analysis has it. */
const PREF_KEY = 'rla.reportLanguage'
const OTHER = '__other'

export function ReportPane({
  meta,
  report
}: {
  meta: AnalysisMeta
  report: string | null
}): React.JSX.Element {
  const prompt = usePrompt()
  const origLang = resolveReportLanguage(meta.reportLanguage)
  const origCode = origLang?.code ?? ''
  const [state, setState] = useState<ReportTranslations>({ items: [], running: null })
  /** '' = the original report.md; otherwise a language code. */
  const [view, setView] = useState('')
  const [loaded, setLoaded] = useState<{ code: string; text: string | null } | null>(null)
  const [live, setLive] = useState('')
  const [error, setError] = useState('')
  const prefAppliedFor = useRef('')

  const refresh = useCallback(async (): Promise<void> => {
    const s = await api.getReportTranslations(meta.id)
    setState(s)
    if (s.running) setLive(s.running.text)
    // a translation that failed or was deleted is no longer there to show
    setView((v) => (v && !s.items.some((t) => t.code === v) && s.running?.code !== v ? '' : v))
  }, [meta.id])

  // Load saved translations on open (selecting the preferred language once) and when report.md changes.
  useEffect(() => {
    let alive = true
    void api.getReportTranslations(meta.id).then((s) => {
      if (!alive) return
      setState(s)
      if (s.running) setLive(s.running.text)
      if (prefAppliedFor.current !== meta.id) {
        prefAppliedFor.current = meta.id
        const pref = localStorage.getItem(PREF_KEY)
        if (
          pref &&
          pref !== origCode &&
          (s.items.some((t) => t.code === pref) || s.running?.code === pref)
        ) {
          setView(pref)
          return
        }
      }
      setView((v) => (v && !s.items.some((t) => t.code === v) && s.running?.code !== v ? '' : v))
    })
    return () => {
      alive = false
    }
  }, [meta.id, origCode, report])

  useEffect(
    () =>
      api.on('analysis:translation', (id, payload) => {
        if (id !== meta.id) return
        const e = payload as TranslationEvent
        if (e.started) {
          setError('')
          setLive('')
          setView(e.lang)
          void refresh()
        }
        if (e.text !== undefined) setLive(e.text)
        if (e.done || e.error) void refresh()
        if (e.error) setError(e.error)
      }),
    [meta.id, refresh]
  )

  const current = state.items.find((t) => t.code === view)
  const runningHere = !!view && state.running?.code === view

  useEffect(() => {
    if (!view) return
    let alive = true
    const code = view
    void api.readReportTranslation(meta.id, code).then((text) => alive && setLoaded({ code, text }))
    return () => {
      alive = false
    }
  }, [meta.id, view, current?.translatedAt])

  const text = loaded?.code === view ? loaded.text : null

  const choose = (code: string): void => {
    setView(code)
    if (code) localStorage.setItem(PREF_KEY, code)
    else localStorage.removeItem(PREF_KEY)
  }

  const start = async (lang: ReportLanguage): Promise<void> => {
    setError('')
    try {
      await api.translateReport(meta.id, lang)
      choose(lang.code)
    } catch (e) {
      setError(ipcError(e))
    }
  }

  const pickTarget = async (value: string): Promise<void> => {
    if (!value) return
    if (value === OTHER) {
      const name = (
        await prompt(t('Translate report'), {
          label: t('Language (in English, e.g. Polish)'),
          okLabel: t('Translate')
        })
      )?.trim()
      const lang = resolveReportLanguage(name)
      if (!lang) return
      if (lang.code === origCode) {
        choose('')
        return
      }
      const have = state.items.find((t) => t.code === lang.code)
      if (have && !have.stale) choose(lang.code)
      else await start(lang)
      return
    }
    if (value === origCode) {
      choose('')
      return
    }
    const lang = REPORT_LANGUAGES.find((l) => l.code === value)
    if (!lang) return
    const have = state.items.find((t) => t.code === value)
    if (have && !have.stale) choose(value)
    else await start(lang)
  }

  if (report === null) {
    return (
      <Empty icon={<FileText size={30} strokeWidth={1.6} />} title={t('No report yet')}>
        {origLang
          ? tj(
              'The agent writes {file} (in {language}) in its workspace when it reaches a conclusion. You can also ask it to in a follow-up.',
              { file: <code>report.md</code>, language: origLang.label }
            )
          : tj(
              'The agent writes {file} in its workspace when it reaches a conclusion. You can also ask it to in a follow-up.',
              { file: <code>report.md</code> }
            )}
      </Empty>
    )
  }

  const busy = !!state.running
  const viewing = view ? (current ?? state.running) : null
  const known = new Set(state.items.map((t) => t.code))
  const hasTabs = state.items.length > 0 || !!state.running

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {hasTabs ? (
          <div className="inline-flex flex-wrap items-center rounded-[8px] bg-black/[0.06] p-[2px]">
            <LangPill
              active={!view}
              onClick={() => choose('')}
              title={
                origLang
                  ? t('Original report ({language})', {
                      language: reportLanguageOptionText(origLang)
                    })
                  : undefined
              }
            >
              {origLang ? t('Original ({language})', { language: origLang.label }) : t('Original')}
            </LangPill>
            {state.items.map((tr) => {
              const spinning = state.running?.code === tr.code
              return (
                <LangPill
                  key={tr.code}
                  active={view === tr.code}
                  onClick={() => choose(tr.code)}
                  title={
                    tr.stale
                      ? t('{language} — outdated (report changed)', {
                          language: reportLanguageOptionText(tr)
                        })
                      : t('{language} — translated {when}', {
                          language: reportLanguageOptionText(tr),
                          when: timeAgo(tr.translatedAt)
                        })
                  }
                >
                  {spinning && <Loader2 size={11} className="animate-spin text-brand-500" />}
                  {tr.label}
                  {tr.stale && !spinning && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  )}
                </LangPill>
              )
            })}
            {state.running && !known.has(state.running.code) && (
              <LangPill
                active={view === state.running.code}
                onClick={() => choose(state.running!.code)}
              >
                <Loader2 size={11} className="animate-spin text-brand-500" />
                {state.running.label}
              </LangPill>
            )}
          </div>
        ) : (
          origLang && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/20 bg-brand-500/[0.08] px-2.5 py-1 text-[12px] font-medium text-brand-700"
              title={t('Generated in {language}', {
                language: reportLanguageOptionText(origLang)
              })}
            >
              <Languages size={12} />
              {origLang.label}
            </span>
          )
        )}
        <div className="inline-flex items-center gap-1.5">
          {!hasTabs && !origLang && <Languages size={14} className="text-gray-400" />}
          <select
            aria-label={t('Translate report to language')}
            className={cx(inputBase, 'h-7 py-0.5 text-[12px]')}
            value=""
            disabled={busy}
            onChange={(e) => void pickTarget(e.target.value)}
            title={
              busy
                ? t('A translation is running')
                : t('Translate the report with the analysis agent')
            }
          >
            <option value="">{t('Translate to…')}</option>
            {REPORT_LANGUAGES.map((l) => {
              const isOriginal = origCode === l.code
              return (
                <option key={l.code} value={l.code} disabled={isOriginal}>
                  {reportLanguageOptionText(l)}
                  {isOriginal ? ` ${t('(original)')}` : known.has(l.code) ? ' ✓' : ''}
                </option>
              )
            })}
            <option value={OTHER}>{t('Other language…')}</option>
          </select>
        </div>
        <div className="flex-1" />
        {current && !runningHere && (
          <>
            <span className="text-[11.5px] text-gray-400 tabular-nums">
              {t('translated {when}', { when: timeAgo(current.translatedAt) })}
            </span>
            <Button
              size="sm"
              variant="ghost"
              icon={<RefreshCw size={12} />}
              disabled={busy}
              onClick={() => void start(current)}
              title={t('Translate the current report again')}
            >
              {t('Retranslate')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-gray-500 hover:text-red-600"
              icon={<Trash2 size={13} />}
              title={t('Delete this translation')}
              onClick={async () => {
                await api.deleteReportTranslation(meta.id, current.code)
                choose('')
                await refresh()
              }}
            />
          </>
        )}
        <Button
          size="sm"
          icon={<Download size={13} />}
          disabled={runningHere || (!!view && text === null)}
          onClick={() => api.exportReport(meta.id, view || undefined)}
        >
          {t('Save as…')}
        </Button>
      </div>

      {error && (
        <div className="selectable flex gap-2 rounded-[10px] border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[13px] text-red-700">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {runningHere && (
        <div className="flex items-center gap-2 rounded-[10px] border border-brand-500/20 bg-brand-500/[0.07] px-3.5 py-2.5 text-[13px] text-brand-700">
          <Loader2 size={14} className="animate-spin text-brand-500" />
          <span className="flex-1">
            {t('Translating to {language}… {agent} translates outside the conversation.', {
              language: viewing?.label ?? '',
              agent: AGENT_LABELS[agentKindOf(meta.agent)]
            })}
          </span>
          <Button
            size="sm"
            variant="danger"
            icon={<Square size={11} />}
            onClick={() => api.cancelTranslation(meta.id)}
          >
            {t('Cancel')}
          </Button>
        </div>
      )}

      {current?.stale && !runningHere && (
        <div className="flex items-center gap-2 rounded-[10px] border border-amber-500/25 bg-amber-500/[0.08] px-3.5 py-2.5 text-[13px] text-amber-800">
          <AlertTriangle size={14} className="shrink-0" />
          <span className="flex-1">{t('The report changed after this translation was made.')}</span>
          <Button
            size="sm"
            icon={<RefreshCw size={12} />}
            disabled={busy}
            onClick={() => void start(current)}
          >
            {t('Retranslate')}
          </Button>
        </div>
      )}

      <div className="mac-card p-6 sm:p-7">
        {!view ? (
          <Markdown text={report} className="prose-base" />
        ) : runningHere ? (
          live ? (
            <Markdown text={live} className="prose-base" />
          ) : (
            <p className="text-[13px] text-gray-500">{t('Waiting for the agent…')}</p>
          )
        ) : text !== null ? (
          <Markdown text={text} className="prose-base" />
        ) : (
          <div className="flex items-center gap-2 text-[13px] text-gray-500">
            <Loader2 size={14} className="animate-spin text-brand-500" /> {t('Loading…')}
          </div>
        )}
      </div>
    </div>
  )
}

function LangPill({
  active,
  onClick,
  title,
  children
}: {
  active: boolean
  onClick: () => void
  title?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-[background-color,color,box-shadow]',
        active
          ? 'bg-white text-gray-900 shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_0.5px_rgba(0,0,0,0.05)]'
          : 'text-gray-600 hover:text-gray-900'
      )}
    >
      {children}
    </button>
  )
}
