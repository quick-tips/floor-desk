export type TemplateId = 'root' | 'fault' | 'health' | 'custom'

/** Starting questions for an analysis (New analysis, and Download logs → Download & analyze). */
export const TEMPLATES: { id: TemplateId; label: string; text: string }[] = [
  {
    id: 'root',
    label: 'Root cause',
    text: 'Investigate this log dump. Find all faults, identify the primary fault and its root cause, list contributing problems, and write the incident report.'
  },
  {
    id: 'fault',
    label: 'Specific fault',
    text: 'The robot stopped with the fault code(s) below around the given time. Find the root cause, the evidence for it, what was ruled out, and what to check on site.'
  },
  {
    id: 'health',
    label: 'Health check',
    text: 'Do a general health check of this robot from the logs: recurring errors and warnings, localization / camera / sensor health, motion and driver issues, network and battery. Rank the findings by severity.'
  },
  { id: 'custom', label: 'Custom', text: '' }
]
