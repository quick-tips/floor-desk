// Robot logs downloaded from VOS and, on request, analyzed as soon as they arrive: the download,
// then extraction into the library, the robot's VOS errors (given to the agent) and the analysis.

import type {
  AutoAnalysis,
  Job,
  RobotLogStage,
  VosDownload,
  VosRobotLogRequest,
  VosRobotLogResult
} from "../shared/types";
import { createAnalysis } from "./agent";
import { importArchive, runJob, setJobProgress, setJobStep } from "./library";
import { getSettings, resolveLocation } from "./settings";
import { broadcast, errMsg, formatBytes, mainEvents } from "./util";
import * as vos from "./vos";
import { t, tl } from "../shared/i18n";

/** Runs once the logs are a dump, before its analysis starts; `step` says what it is doing. */
type OnDump = (dumpId: string, step: (detail: string) => void) => Promise<void>

/** What follows a download from outside: see downloadRobotLogs. */
export interface RobotLogHooks {
  onDump?: OnDump
  /** Gets the id of the job the download runs as in the jobs list, as it starts. */
  onJob?: (jobId: string) => void
}

const STAGE_TEXT: Record<RobotLogStage, string> = {
  extracting: tl('Extracting into the log library…'),
  analyzing: tl('Starting the analysis…')
}

/**
 * Downloads the robot's logs around a time into the Downloads folder (see vos.downloadRobotLogs).
 * With `analyze`, then extracts them into the library and starts that analysis on the dump inside;
 * the stages are broadcast as 'vos:robotLogs' (key, stage). Problems after the download come back
 * in `analyzeError`, so the saved file is still reported.
 *
 * The whole run is a job, so the Log dumps page shows how far it is (VOS collecting, bytes, the
 * stages after) whether or not the window that asked for it is still open.
 *
 * `onDump` runs once the logs are a dump in the library, before the analysis starts (the phone
 * moves the photos and videos taken meanwhile into it, and waits for those still coming); what it
 * throws stops nothing. `onJob` is told the job's id, so the phone's list of the jobs can tell
 * which download each is.
 */
export async function downloadRobotLogs(
  req: VosRobotLogRequest,
  { onDump, onJob }: RobotLogHooks = {}
): Promise<VosRobotLogResult> {
  const settings = await getSettings()
  const loc = resolveLocation(settings, req.locationId)
  const out: { result?: VosRobotLogResult; failure?: unknown } = {}
  const label = t('Robot logs · {robot} · {at} ±{n} min', {
    robot: req.label,
    at: req.at,
    n: req.minutes
  })
  await runJob('vos', label, async (job) => {
    onJob?.(job.id)
    const onDownload = (key: unknown, got: unknown, total: unknown): void => {
      if (key !== req.key) return
      const g = Number(got) || 0
      const all = Number(total) || 0
      const text = all
        ? t('{got} of {total}', { got: formatBytes(g), total: formatBytes(all) })
        : formatBytes(g)
      setJobProgress(job, all ? g / all : undefined, text)
    }
    mainEvents.on('vos:download', onDownload)
    try {
      setJobStep(job, t('VOS is collecting the logs from the robot…'))
      const saved = await vos.downloadRobotLogs({ ...req, locationId: loc.id })
      job.outputPath = saved.file
      out.result = req.analyze ? await analyze(req, req.analyze, loc.id, saved, job, onDump) : saved
    } catch (e) {
      out.failure = e
      throw e
    } finally {
      mainEvents.off('vos:download', onDownload)
    }
  })
  if (out.result) return out.result
  throw out.failure ?? new Error(t('The download did not finish'))
}

/** The steps after the download: extract it, fetch the robot's VOS errors, start the analysis. */
async function analyze(
  req: VosRobotLogRequest,
  auto: AutoAnalysis,
  locationId: string,
  saved: VosDownload,
  job: Job,
  onDump?: OnDump
): Promise<VosRobotLogResult> {
  const stage = (s: RobotLogStage): void => {
    setJobStep(job, t(STAGE_TEXT[s]))
    broadcast('vos:robotLogs', req.key, s)
  }
  // the file is moved to the backup folder once extracted, when Settings say to
  let file = saved.file
  try {
    stage('extracting')
    const imported = await importArchive(saved.file, locationId)
    file = job.outputPath = imported.archive
    const [dump] = imported.dumps
    if (!dump) {
      throw new Error(
        t(
          'The download holds no log dump the library recognizes (no params-v9.json or module folders)'
        )
      )
    }
    // its own problems are its to tell: the analysis starts anyway
    await onDump?.(dump.id, (detail) => setJobStep(job, detail)).catch(() => undefined)
    stage('analyzing')
    // as for any new dump: its VOS errors around the collection go into the agent's instructions
    if ((await getSettings()).vosAutoFetch) await vos.fetchDumpErrors(dump.id)
    const meta = await createAnalysis({
      dumpId: dump.id,
      title: auto.title,
      titleAuto: true,
      prompt: auto.prompt,
      agent: auto.agent,
      // the model and effort Settings give that agent
      model: '',
      effort: '',
      reportLanguage: auto.reportLanguage
    })
    return { ...saved, file, dumpId: dump.id, analysisId: meta.id }
  } catch (e) {
    const analyzeError = errMsg(e)
    // the download worked, so the job is done; it says what did not
    job.error = t('No analysis: {error}', { error: analyzeError })
    return { ...saved, file, analyzeError }
  }
}
