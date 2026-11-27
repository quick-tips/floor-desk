// Robot logs downloaded from VOS and, on request, analyzed as soon as they arrive: the download,
// then extraction into the library, the robot's VOS errors (given to the agent) and the analysis.

import type { RobotLogStage, VosRobotLogRequest, VosRobotLogResult } from "../shared/types";
import { createAnalysis } from "./agent";
import { importArchive } from "./library";
import { effectiveTypeId, getRobotTypes } from "./robotTypes";
import { getSettings, resolveLocation } from "./settings";
import { broadcast } from "./util";
import * as vos from "./vos";

/**
 * Downloads the robot's logs around a time into the Downloads folder (see vos.downloadRobotLogs).
 * With `analyze`, then extracts them into the library and starts that analysis on the dump inside,
 * with its robot type's skills; the stages are broadcast as 'vos:robotLogs' (key, stage). Problems
 * after the download come back in `analyzeError`, so the saved file is still reported.
 */
export async function downloadRobotLogs(req: VosRobotLogRequest): Promise<VosRobotLogResult> {
  const settings = await getSettings()
  const loc = resolveLocation(settings, req.locationId)
  const saved = await vos.downloadRobotLogs({ ...req, locationId: loc.id })
  if (!req.analyze) return saved
  const stage = (s: RobotLogStage): void => broadcast('vos:robotLogs', req.key, s)
  try {
    stage('extracting')
    const [dump] = await importArchive(saved.file, loc.id)
    if (!dump) {
      throw new Error(
        'The download holds no log dump the library recognizes (no params-v9.json or module folders)'
      )
    }
    stage('analyzing')
    // as for any new dump: its VOS errors around the collection go into the agent's instructions
    if ((await getSettings()).vosAutoFetch) await vos.fetchDumpErrors(dump.id)
    const type = (await getRobotTypes()).find((t) => t.id === effectiveTypeId(dump))
    const meta = await createAnalysis({
      dumpId: dump.id,
      title: req.analyze.title,
      prompt: req.analyze.prompt,
      skills: type?.skills ?? [],
      agent: req.analyze.agent,
      // the model and effort Settings give that agent
      model: '',
      effort: '',
      reportLanguage: req.analyze.reportLanguage
    })
    return { ...saved, dumpId: dump.id, analysisId: meta.id }
  } catch (e) {
    return { ...saved, analyzeError: e instanceof Error ? e.message : String(e) }
  }
}
