import { useMemo, useState } from 'react'
import { Check, ClipboardCopy, Lightbulb, RotateCcw, Trash2, X } from 'lucide-react'
import {
  type SkillSuggestion,
  type SkillSuggestionStatus,
  skillVersionLabel
} from '../../../shared/types'
import { api, useAnalyses, useSkillSuggestions } from '../lib/hooks'
import { timeAgo } from '../lib/format'
import { useNav } from '../lib/nav'
import { Markdown } from './Markdown'
import { Badge, Button, Empty, SegmentedControl } from './ui'

type Filter = SkillSuggestionStatus | 'all'

const CONFIDENCE_COLORS: Record<SkillSuggestion['confidence'], string> = {
  high: '#30a46c',
  medium: '#ff9f0a',
  low: '#8e8e93'
}

/** A suggestion as Markdown, to paste into an agent (or an issue) that makes the change. */
function asMarkdown(s: SkillSuggestion): string {
  return [
    `## ${s.title}`,
    '',
    `File: \`${s.file}\` · confidence: ${s.confidence}`,
    '',
    '### Why',
    ...s.sightings.map(
      (x) =>
        `- ${x.analysisTitle}${x.skillVersion ? ` (skill ${skillVersionLabel(x.skillVersion)})` : ''}: ${x.why}`
    ),
    '',
    '### Change',
    s.change,
    ...(s.check ? ['', '### Check', s.check] : [])
  ].join('\n')
}

/**
 * The skill changes agents proposed with the suggest_skill_update tool, for the user to apply,
 * dismiss or hand to an agent. Analyses that ran into the same problem are listed on one card.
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
  const [filter, setFilter] = useState<Filter>('open')
  const counts = useMemo(() => {
    const c = { open: 0, done: 0, dismissed: 0 }
    for (const s of suggestions) c[s.status]++
    return c
  }, [suggestions])
  const shown = suggestions.filter((s) => filter === 'all' || s.status === filter)

  if (suggestions.length === 0)
    return (
      <Empty icon={<Lightbulb size={30} strokeWidth={1.6} />} title="No suggestions yet">
        Agents file proposed changes to the skill here as they analyse dumps: a script that failed,
        a check they had to do by hand, a new failure mode.
      </Empty>
    )

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center gap-2 border-b border-black/[0.07] bg-[#fafafa] px-4 py-2">
        <SegmentedControl
          size="sm"
          value={filter}
          onChange={setFilter}
          ariaLabel="Suggestions shown"
          options={[
            { value: 'open', label: `Open (${counts.open})` },
            { value: 'done', label: `Done (${counts.done})` },
            { value: 'dismissed', label: `Dismissed (${counts.dismissed})` },
            { value: 'all', label: 'All' }
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {shown.length === 0 && (
          <p className="p-4 text-[13px] text-gray-500">Nothing {filter} here.</p>
        )}
        {shown.map((s) => (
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

  const setStatus = (status: SkillSuggestionStatus): void =>
    void api.setSkillSuggestionStatus(s.id, status)

  return (
    <div className="border-b border-black/[0.055] px-4 py-3.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13.5px] font-semibold text-gray-900">{s.title}</span>
            {s.status !== 'open' && <Badge>{s.status}</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-gray-500">
            {fileExists ? (
              <button
                className="font-mono font-medium text-brand-600 hover:underline"
                onClick={() => onOpen(s.file)}
                title={`Open ${s.file} in the editor`}
              >
                {s.file}
              </button>
            ) : (
              <span className="font-mono" title="Not in the skill (yet)">
                {s.file}
              </span>
            )}
            <Badge color={CONFIDENCE_COLORS[s.confidence]}>{s.confidence} confidence</Badge>
            {s.sightings.length > 1 && (
              <Badge color="#0a84ff">{s.sightings.length} analyses ran into it</Badge>
            )}
            <span>· {timeAgo(s.updatedAt)}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            icon={copied ? <Check size={12} /> : <ClipboardCopy size={12} />}
            title="Copy as Markdown, to hand to an agent that makes the change"
            onClick={() => {
              void navigator.clipboard.writeText(asMarkdown(s)).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              })
            }}
          >
            Copy
          </Button>
          {s.status === 'open' ? (
            <>
              <Button
                size="sm"
                icon={<Check size={12} />}
                title="The change is in the skill. An analysis that runs into it again opens it again."
                onClick={() => setStatus('done')}
              >
                Done
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<X size={12} />}
                title="Not worth doing: agents no longer see it"
                onClick={() => setStatus('dismissed')}
              >
                Dismiss
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              icon={<RotateCcw size={12} />}
              onClick={() => setStatus('open')}
            >
              Reopen
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-gray-500 hover:text-red-600"
            icon={<Trash2 size={12} />}
            title="Delete"
            onClick={async () => {
              if (await api.confirm(`Delete the suggestion "${s.title}"?`, undefined, 'Delete'))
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
              <span className="font-medium text-gray-500" title="This analysis was deleted">
                {x.analysisTitle}
              </span>
            )}
            {x.skillVersion && (
              <span className="text-gray-400"> · skill {skillVersionLabel(x.skillVersion)}</span>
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
            {expanded ? 'Show less' : 'Show all'}
          </button>
        )}
      </div>
      {s.check && (
        <p className="selectable mt-1.5 text-[12px] text-gray-600">
          <span className="font-medium text-gray-700">Check: </span>
          {s.check}
        </p>
      )}
    </div>
  )
}
