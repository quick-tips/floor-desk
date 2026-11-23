/** Model choices passed to `claude --model` (aliases resolve to the latest model of that family). */
export const MODELS = [
  { value: '', label: 'Default' },
  { value: 'opus', label: 'Opus (latest)' },
  { value: 'sonnet', label: 'Sonnet (latest)' },
  { value: 'fable', label: 'Fable (latest)' },
  { value: 'haiku', label: 'Haiku (latest)' }
]
export const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max']
