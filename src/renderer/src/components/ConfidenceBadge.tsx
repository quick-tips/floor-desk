import type { AnalysisFindings } from '../../../shared/types'
import { t, tl } from '../lib/i18n'
import { Badge } from './ui'

type Confidence = AnalysisFindings['confidence']

const COLORS: Record<Confidence, string> = {
  high: '#30a46c',
  medium: '#ff9f0a',
  low: '#8e8e93'
}

const LABELS: Record<Confidence, string> = {
  high: tl('high confidence'),
  medium: tl('medium confidence'),
  low: tl('low confidence')
}

/** How sure the agent is of a finding, or of a skill change it suggests. */
export function ConfidenceBadge({ of }: { of: Confidence }): React.JSX.Element {
  return <Badge color={COLORS[of]}>{LABELS[of] ? t(LABELS[of]) : of}</Badge>
}
