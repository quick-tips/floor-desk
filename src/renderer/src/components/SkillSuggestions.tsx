import { useMemo, useState } from 'react'
import { Check, ClipboardCopy, Download, Lightbulb, Trash2 } from 'lucide-react'
import {
  type AnalysisMeta,
  analysisSkillSuggestionsMarkdown,
  type SkillSuggestion,
  skillSuggestionMarkdown,
  skillVersionLabel
} from '../../../shared/types'
import { api, useAnalyses, useSkillSuggestions } from '../lib/hooks'
import { timeAgo } from '../lib/format'
import { useNav } from '../lib/nav'
import { t, tl, tp } from '../lib/i18n'
import { Markdown } from './Markdown'
import { Badge, Button, Empty } from './ui'

const CONFIDENCE_COLORS: Record<SkillSuggestion['confidence'], string> = {
  high: '#30a46c',
  medium: '#ff9f0a',
  low: '#8e8e93'
}

const CONFIDENCE_LABELS: Record<SkillSuggestion['confidence'], string> = {
  high: tl('high confidence'),
  medium: tl('medium confidence'),
  low: tl('low confidence')
}

const STATUS_LABELS: Record<SkillSuggestion['status'], string> = {
  open: tl('open'),
  done: tl('done'),
  dismissed: tl('dismissed')
}

/**
 * One analysis' Skill suggestions tab: the skill changes it filed or ran into, apart from its
 * report, as one Markdown document to copy or save for an agent that decides on them.
 */
export function AnalysisSkillSuggestions({
  meta,
  suggestions
}: {
  meta: AnalysisMeta
  suggestions: SkillSuggestion[]
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const text = useMemo(
    () => analysisSkillSuggestionsMarkdown(meta, suggestions),
    [meta, suggestions]
  )

  if (text === null)
    return (
      <Empty icon={<Lightbulb size={30} strokeWidth={1.6} />} title={t('No skill suggestions')}>
        {t(
          'Changes the agent proposes to the diagnosis skill while analysing this dump show here, apart from the report: a script that failed, a check it had to do by hand, a new failure mode, a difference from what the skill describes.'
        )}
      </Empty>
    )

  return (
    <div className="space-y-3.5">
      <div className="flex items-center gap-1.5">
        <span className="text-[12.5px] text-gray-500">
          {tp(suggestions.length, '{n} suggestion', '{n} suggestions')} ·{' '}
          {t('not part of the report')}
        </span>
        <div className="flex-1" />
        <Button
          size="sm"
          icon={copied ? <Check size={13} /> : <ClipboardCopy size={13} />}
          title={t('Copy as Markdown, to hand to an agent')}
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            })
          }}
        >
          {t('Copy')}
        </Button>
        <Button
          size="sm"
          icon={<Download size={13} />}
          onClick={() => api.exportSkillSuggestions(meta.id)}
        >
          {t('Save as…')}
        </Button>
      </div>
      <div className="mac-card p-6 sm:p-7">
        <Markdown text={text} className="prose-base" />
      </div>
    </div>
  )
}

/**
 * The skill changes agents proposed with the suggest_skill_update tool, to hand to an agent that
 * decides on them, or delete. Analyses that ran into the same problem are listed on one card.
 */
export function SkillSuggestions({
  onOpen,
  files
}: {
  onOpen: (path: string) => void
  /** Paths in the skill, to link only files that exist. */
  files: Set<string>
}): React.JSX.Element {
  const suggestions = useSkillSuggestions()

  if (suggestions.length === 0)
    return (
      <Empty icon={<Lightbulb size={30} strokeWidth={1.6} />} title={t('No suggestions yet')}>
        {t(
          'Agents file proposed changes to the skill here as they analyse dumps: a script that failed, a check they had to do by hand, a new failure mode.'
        )}
      </Empty>
    )

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {suggestions.map((s) => (
          <SuggestionCard key={s.id} s={s} onOpen={onOpen} fileExists={files.has(s.file)} />
        ))}
      </div>
    </div>
  )
}

function SuggestionCard({
  s,
  onOpen,
  fileExists
}: {
  s: SkillSuggestion
  onOpen: (path: string) => void
  fileExists: boolean
}): React.JSX.Element {
  const { go } = useNav()
  const [analyses] = useAnalyses()
  const [expanded, setExpanded] = useState(false)
  const [copied, setCopied] = useState(false)
  const existing = useMemo(() => new Set(analyses.map((a) => a.id)), [analyses])
  const long = s.change.split('\n').length > 14 || s.change.length > 1200

  return (
    <div className="border-b border-black/[0.055] px-4 py-3.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13.5px] font-semibold text-gray-900">{s.title}</span>
            {s.status !== 'open' && (
              <Badge>{STATUS_LABELS[s.status] ? t(STATUS_LABELS[s.status]) : s.status}</Badge>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-gray-500">
            {fileExists ? (
              <button
                className="font-mono font-medium text-brand-600 hover:underline"
                onClick={() => onOpen(s.file)}
                title={t('Open {file} in the editor', { file: s.file })}
              >
                {s.file}
              </button>
            ) : (
              <span className="font-mono" title={t('Not in the skill (yet)')}>
                {s.file}
              </span>
            )}
            <Badge color={CONFIDENCE_COLORS[s.confidence]}>
              {CONFIDENCE_LABELS[s.confidence] ? t(CONFIDENCE_LABELS[s.confidence]) : s.confidence}
            </Badge>
            {s.sightings.length > 1 && (
              <Badge color="#0a84ff">
                {t('{n} analyses ran into it', { n: s.sightings.length })}
              </Badge>
            )}
            <span>· {timeAgo(s.updatedAt)}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            icon={copied ? <Check size={12} /> : <ClipboardCopy size={12} />}
            title={t('Copy as Markdown, to hand to an agent that makes the change')}
            onClick={() => {
              void navigator.clipboard.writeText(skillSuggestionMarkdown(s)).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              })
            }}
          >
            {t('Copy')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-gray-500 hover:text-red-600"
            icon={<Trash2 size={12} />}
            title={t(
              'Delete, once the skill has it or you decide against it: agents no longer see it'
            )}
            onClick={async () => {
              if (
                await api.confirm(
                  t('Delete the suggestion "{title}"?', { title: s.title }),
                  undefined,
                  t('Delete')
                )
              )
                await api.deleteSkillSuggestion(s.id)
            }}
          />
        </div>
      </div>

      <ul className="mt-2 space-y-1 text-[12.5px] text-gray-700">
        {s.sightings.map((x) => (
          <li key={x.analysisId} className="selectable">
            {existing.has(x.analysisId) ? (
              <button
                className="font-medium text-brand-600 hover:underline"
                onClick={() => go({ page: 'analyses', analysisId: x.analysisId })}
              >
                {x.analysisTitle}
              </button>
            ) : (
              <span className="font-medium text-gray-500" title={t('This analysis was deleted')}>
                {x.analysisTitle}
              </span>
            )}
            {x.skillVersion && (
              <span className="text-gray-400">
                {' '}
                · {t('skill {version}', { version: skillVersionLabel(x.skillVersion) })}
              </span>
            )}
            <span className="text-gray-400"> — </span>
            {x.why}
          </li>
        ))}
      </ul>

      <div className="relative mt-2">
        <div
          className={
            long && !expanded
              ? 'max-h-64 overflow-hidden rounded-[8px] bg-canvas/60 px-3 py-2'
              : 'rounded-[8px] bg-canvas/60 px-3 py-2'
          }
        >
          <Markdown text={s.change} />
        </div>
        {long && (
          <button
            className="mt-1 text-[12px] font-medium text-brand-600 hover:underline"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t('Show less') : t('Show all')}
          </button>
        )}
      </div>
      {s.check && (
        <p className="selectable mt-1.5 text-[12px] text-gray-600">
          <span className="font-medium text-gray-700">{t('Check:')} </span>
          {s.check}
        </p>
      )}
    </div>
  )
}
