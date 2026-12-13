// Starting questions for an analysis, and the message Download & analyze gives the agent: shared by
// the window (New analysis, Download logs) and the phone link, so both ask the same way.

import { t, tl } from './i18n'
import { msToWall, wallToMs } from './vos'

export type TemplateId = 'root' | 'fault' | 'health' | 'custom'

/**
 * Starting questions for an analysis (New analysis, and Download logs → Download & analyze). The
 * labels are shown with t(); the questions go to the agent as they are, in English.
 */
export const TEMPLATES: { id: TemplateId; label: string; text: string }[] = [
  {
    id: 'root',
    label: tl('Root cause'),
    text: 'Investigate this log dump. Find all faults, identify the primary fault and its root cause, list contributing problems, and write the incident report.'
  },
  {
    id: 'fault',
    label: tl('Specific fault'),
    text: 'The robot stopped with the fault code(s) below around the given time. Find the root cause, the evidence for it, what was ruled out, and what to check on site.'
  },
  {
    id: 'health',
    label: tl('Health check'),
    text: 'Do a general health check of this robot from the logs: recurring errors and warnings, localization / camera / sensor health, motion and driver issues, network and battery. Rank the findings by severity.'
  },
  { id: 'custom', label: tl('Custom'), text: '' }
]

/**
 * The title and message of an analysis started on robot logs downloaded from VOS around `time`
 * (a wall time on this computer's clock, in `timeZone`), `minutes` before and after.
 */
export function robotLogsAnalysis(o: {
  template: TemplateId
  question: string
  codes: string
  /** What VOS recorded that the logs are downloaded for (an event or error). */
  event?: string
  time: string
  minutes: number
  timeZone: string
}): { title: string; prompt: string } {
  const tpl = TEMPLATES.find((x) => x.id === o.template) ?? TEMPLATES[0]
  const question = o.question.trim()
  const codes = o.codes.trim()
  const subject =
    codes ||
    (o.template !== 'custom' ? t(tpl.label) : question.split('\n')[0].slice(0, 60)) ||
    t('Analysis')
  const mid = wallToMs(o.time)
  const range =
    mid === null ? '' : `${msToWall(mid - o.minutes * 60e3)} – ${msToWall(mid + o.minutes * 60e3)}`
  const prompt = [
    question,
    codes && `Fault code(s): ${codes}`,
    o.event && `What VOS recorded: ${o.event}`,
    o.template !== 'health' &&
      `Incident time: ${o.time} (${o.timeZone}, this computer's time zone)`,
    `These logs were downloaded from VOS for ${range} (${o.minutes} min before and after ${o.time}). The time in the dump folder's name may be that center time rather than when the robot collected the logs.`
  ]
    .filter(Boolean)
    .join('\n\n')
  return { title: `${subject} @ ${o.time.slice(0, 16)}`, prompt }
}
