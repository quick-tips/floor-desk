import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { promises as fsp } from 'fs'
import { join } from 'path'
import {
  type AgentKind,
  analysisSkillSuggestionsMarkdown,
  type ContinueChoice,
  type FloorPicksInput,
  type Location,
  type ReportLanguage,
  type RobotType,
  type Settings,
  SKILL_ID,
  type TicketInput,
  type TicketRewriteInput,
  type VosConnectionInput,
  type VosErrorLogRequest,
  type VosErrorMapQuery,
  type VosErrorRangeQuery,
  type VosEventQuery,
  type VosLogTarget,
  type VosRobotLogRequest
} from '../shared/types'
import * as agent from './agent'
import * as dumpExport from './dumpExport'
import * as floorMap from './floorMap'
import * as floorPicks from './floorPicks'
import * as library from './library'
import * as links from './links'
import * as media from './media'
import { PHOTO_EXTENSIONS, VIDEO_EXTENSIONS } from '../shared/media'
import * as robotTypes from './robotTypes'
import { agents } from './agents'
import {
  deleteLocation,
  getSettings,
  saveLocation,
  saveSettings,
  setActiveLocation
} from './settings'
import * as skill from './skill'
import * as skillSuggestions from './skillSuggestions'
import { cancelRewrite, rewriteDescription } from './ticketRewrite'
import * as tickets from './tickets'
import * as translate from './translate'
import * as vos from './vos'
import { addVosAppLocation, dismissVosAppPrompt, getVosAppPrompt } from './vosAppWatch'
import * as phone from './phone/server'
import { downloadFromWindow } from './phone/jobs'
import * as timeZoneCheck from './timeZoneCheck'
import * as updater from './updater'
import { errMsg } from './util'
import { t } from '../shared/i18n'

function win(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
}

export function registerIpc(): void {
  const h = ipcMain.handle.bind(ipcMain)

  // ---- settings & environment
  h('settings:get', () => getSettings())
  h('settings:save', async (_e, patch: Partial<Settings>) => {
    const s = await saveSettings(patch)
    // the check it starts can take a while: the save does not wait for it
    if (patch.nightlyUpdates !== undefined) void updater.setNightlyUpdates(s.nightlyUpdates)
    return s
  })

  // ---- locations
  h('locations:setActive', (_e, id: string) => setActiveLocation(id))
  h('locations:save', async (_e, loc: Location) => {
    const r = await saveLocation(loc)
    if (r.vosChanged) vos.resetSession(r.location.id)
    if (r.libraryDirChanged) void library.rescan()
    return { settings: r.settings, location: r.location }
  })
  h('locations:delete', async (_e, id: string) => {
    const { settings, fallbackId } = await deleteLocation(id)
    await vos.deletePassword(id)
    await floorPicks.setPassword(id, '')
    await agent.reassignLocation(id, fallbackId)
    await library.reassignLocation(id, fallbackId)
    return settings
  })
  h('agents:detect', async (_e, kind: AgentKind) => (await agents()).detect(kind))
  h('agents:status', async (_e, kind: AgentKind) => (await agents()).status(kind))
  h('agents:test', async (_e, kind: AgentKind, p: string) => (await agents()).test(kind, p))
  h('agents:models', async (_e, kind: AgentKind, refresh?: boolean) => {
    try {
      return { models: await (await agents()).models(kind, { refresh }) }
    } catch (e) {
      return { models: [], error: errMsg(e) }
    }
  })
  h('dialog:folder', async (_e, title?: string) => {
    const w = win()
    const opts = { title: title ?? t('Choose a folder'), properties: ['openDirectory' as const] }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : r.filePaths[0]
  })
  h('dialog:archives', async () => {
    const w = win()
    const opts = {
      title: t('Choose log archives'),
      properties: ['openFile' as const, 'multiSelections' as const],
      filters: [
        { name: t('Log archives'), extensions: ['gz', 'tgz', '7z', 'zip', 'tar', 'xz', 'bz2'] }
      ]
    }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? [] : r.filePaths
  })
  h('dialog:confirm', async (_e, message: string, detail?: string, okLabel?: string) => {
    const w = win()
    const opts = {
      type: 'question' as const,
      buttons: [okLabel ?? t('OK'), t('Cancel')],
      defaultId: 0,
      cancelId: 1,
      message,
      detail
    }
    const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
    return r.response === 0
  })
  h('shell:openPath', async (_e, p: string) => {
    await shell.openPath(p)
  })
  // a downloaded archive may have been moved to the backup folder since (Settings)
  h('shell:showItem', async (_e, p: string) => shell.showItemInFolder(await library.whereNow(p)))
  // links and paths in an analysis' conversation and report
  h('links:resolve', (_e, analysisId: string | null, targets: string[]) =>
    links.resolveLinks(analysisId, targets)
  )
  h('links:open', (_e, analysisId: string | null, target: string, reveal?: boolean) =>
    links.openLink(analysisId, target, reveal)
  )

  // ---- the app's own updates
  h('update:status', () => updater.getUpdateStatus())
  h('update:check', () => updater.checkForUpdates())
  h('update:install', () => updater.installUpdate())

  // ---- phone link
  h('phone:status', () => phone.phoneLinkStatus())
  h('phone:pair', () => phone.pairPhone())
  h('phone:forget', (_e, id: string) => phone.forgetPhone(id))

  // ---- library
  h('library:get', () => library.getLibrary())
  h('library:rescan', () => library.rescan())
  h('library:import', (_e, items: string[], locationId?: string) =>
    library.importPaths(items, locationId)
  )
  h('library:setType', (_e, id: string, typeId: string | null) => library.setDumpType(id, typeId))
  h('library:setLocation', async (_e, id: string, locationId: string) => {
    const changed = await library.setDumpLocation(id, locationId)
    if (changed) {
      await agent.updateDumpLocation(id, locationId)
      await vos.clearDumpErrors(id)
    }
  })
  h('library:setNotes', (_e, id: string, notes: string) => library.setDumpNotes(id, notes))
  h('library:remove', (_e, id: string, del: boolean) => library.removeDump(id, del))
  h('library:unhideAll', () => library.unhideAll())
  h('library:export', async (_e, id: string) => {
    const dump = await library.getDump(id)
    if (!dump) return null
    const format = (await getSettings()).exportFormat
    const w = win()
    const opts = {
      title: t('Export {name} as {format}', { name: dump.name, format }),
      defaultPath: join(app.getPath('downloads'), dumpExport.archiveName(dump, format)),
      // one extension each, the last: exportPath gives a name left as ".gz" its ".tar.gz"
      filters: [
        format === '7z'
          ? { name: t('7z archive'), extensions: ['7z'] }
          : { name: t('tar.gz archive'), extensions: ['gz'] }
      ]
    }
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    const dest = await dumpExport.exportPath(r.filePath, format)
    void dumpExport.exportDump(dump, dest, format)
    return dest
  })
  // ---- a dump's photos and videos
  h('media:list', (_e, dumpId: string) => media.listMedia(dumpId))
  h('media:add', async (_e, dumpId: string, paths?: string[]) => {
    let files = paths
    if (!files) {
      const w = win()
      const opts = {
        title: t('Add photos and videos to this log dump'),
        properties: ['openFile' as const, 'multiSelections' as const],
        filters: [
          { name: t('Photos and videos'), extensions: [...PHOTO_EXTENSIONS, ...VIDEO_EXTENSIONS] }
        ]
      }
      const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
      if (r.canceled) return { added: 0, skipped: [] }
      files = r.filePaths
    }
    return media.addMediaFiles(dumpId, files)
  })
  h('media:remove', (_e, dumpId: string, name: string) => media.removeMedia(dumpId, name))
  h('media:openFolder', (_e, dumpId: string) => media.openMediaFolder(dumpId))

  h('jobs:get', () => library.getJobs())
  h('jobs:clear', () => library.clearFinishedJobs())
  h('jobs:cancel', (_e, id: string) => library.cancelJob(id))

  // ---- VOS
  h('vos:status', (_e, locationId?: string) => vos.getStatus(locationId))
  h('vos:detect', () => vos.detectFromVosApp())
  h('vos:appHasPassword', (_e, server: string, user: string) =>
    vos.vosAppHasPassword(String(server ?? ''), String(user ?? ''))
  )
  h('vos:project', (_e, server: string, protocol: 'https' | 'http', locationId?: string) =>
    vos.projectFor(String(server ?? ''), protocol === 'http' ? 'http' : 'https', locationId)
  )
  h('vosApp:getPrompt', () => getVosAppPrompt())
  h('vosApp:dismissPrompt', () => dismissVosAppPrompt())
  h('vosApp:addLocation', async () => {
    const loc = await addVosAppLocation()
    void library.rescan()
    return loc
  })
  h('vos:setPassword', (_e, locationId: string, password: string) =>
    vos.setPassword(locationId, password)
  )
  h('vos:test', (_e, input: VosConnectionInput) => vos.testConnection(input))
  h('vos:getErrors', (_e, dumpId: string) => vos.getDumpErrors(dumpId))
  h('vos:fetchErrors', (_e, dumpId: string, vin?: string) => vos.fetchDumpErrors(dumpId, vin))
  h('vos:openRaw', async (_e, dumpId: string) => {
    const err = await shell.openPath(vos.rawResponseFile(dumpId))
    if (err) throw new Error(err)
  })
  h('vos:robots', (_e, keyword: string, locationId?: string) => vos.listRobots(keyword, locationId))
  h('vos:errorRange', (_e, q: VosErrorRangeQuery) => vos.getErrorRange(q))
  h('vos:downloadErrorLog', (_e, req: VosErrorLogRequest) => vos.downloadErrorLog(req))
  h('vos:fleetRobots', (_e, locationId?: string) => vos.listFleetRobots(locationId))
  h('vos:errorMap', (_e, q: VosErrorMapQuery) => vos.getErrorMap(q))
  h('vos:floorMap', (_e, locationId: string) => floorMap.getFloorMap(locationId))
  h('vos:readFloorMap', (_e, locationId: string, ip?: string) =>
    floorMap.readFloorMap(locationId, ip)
  )
  h('vos:events', (_e, q: VosEventQuery) => vos.getEvents(q))
  h('vos:exportEvents', (_e, q: VosEventQuery) => vos.exportEvents(q))
  h('vos:logModules', (_e, t: VosLogTarget) => vos.getLogModules(t))
  // followed for the phone too, which can take photos and videos for the logs meanwhile
  h('vos:downloadRobotLogs', (_e, req: VosRobotLogRequest) => downloadFromWindow(req))

  // ---- FloorPicks
  h('floorPicks:hasPassword', (_e, locationId: string) => floorPicks.hasPassword(locationId))
  h('floorPicks:setPassword', (_e, locationId: string, password: string) =>
    floorPicks.setPassword(locationId, password)
  )
  h('floorPicks:test', (_e, input: FloorPicksInput) => floorPicks.testConnection(input))

  // ---- Tools: robot time zones
  h('timeZones:get', (_e, locationId: string) => timeZoneCheck.getTimeZoneReport(locationId))
  h('timeZones:start', (_e, locationId: string, ips?: string[]) =>
    timeZoneCheck.startTimeZoneCheck(locationId, ips)
  )
  h('timeZones:stop', (_e, locationId: string) => timeZoneCheck.stopTimeZoneCheck(locationId))

  // ---- robot types
  h('robotTypes:get', () => robotTypes.getRobotTypes())
  h('robotTypes:save', async (_e, t: RobotType) => {
    const r = await robotTypes.saveRobotType(t)
    await library.redetect()
    return r
  })
  h('robotTypes:delete', async (_e, id: string) => {
    const r = await robotTypes.deleteRobotType(id)
    await library.redetect()
    return r
  })

  // ---- diagnosis skill
  h('skill:get', () => skill.getSkill())
  h('skill:files', () => skill.listSkillFiles())
  h('skill:read', (_e, rel: string) => skill.readSkillFile(rel))
  h('skill:write', (_e, rel: string, content: string) => skill.writeSkillFile(rel, content))
  h('skill:createPath', (_e, rel: string, isDir: boolean) => skill.createSkillPath(rel, isDir))
  h('skill:renamePath', (_e, from: string, to: string) => skill.renameSkillPath(from, to))
  h('skill:deletePath', (_e, rel: string) => skill.deleteSkillPath(rel))
  h('skill:init', () => skill.initSkill())
  h('skill:import', (_e, src: string, overwrite: boolean) => skill.importSkill(src, overwrite))
  h('skill:installToClaude', (_e, overwrite: boolean) => skill.linkSkillToClaude(overwrite))
  h('skill:export', async () => {
    const w = win()
    const opts = {
      title: t('Export "{id}" into folder', { id: SKILL_ID }),
      properties: ['openDirectory' as const, 'createDirectory' as const]
    }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    const res = await skill.exportSkillTo(r.filePaths[0], true)
    return res.path ?? null
  })
  h('skill:scripts', () => skill.listSkillScripts())
  h('skill:runScript', (_e, rel: string, args: string[]) => skill.runSkillScript(rel, args))
  h('skill:reveal', async () => {
    const s = await skill.getSkill()
    if (s) await shell.openPath(s.path)
  })
  h('skillSuggestions:list', () => skillSuggestions.listSkillSuggestions())
  h('skillSuggestions:delete', (_e, id: string) => skillSuggestions.deleteSkillSuggestion(id))

  // ---- analyses
  h('analyses:list', () => agent.listAnalyses())
  h('analyses:get', (_e, id: string) => agent.getAnalysis(id))
  h('analyses:create', (_e, input) => agent.createAnalysis(input))
  h('analyses:send', (_e, id: string, text: string) => agent.sendFollowUp(id, text))
  h('analyses:stop', (_e, id: string) => agent.stopAnalysis(id))
  h('analyses:continue', (_e, id: string, opts?: { gemini?: boolean; with?: ContinueChoice }) =>
    agent.continueAnalysis(id, opts)
  )
  h('analyses:delete', async (_e, id: string) => {
    await translate.cancelTranslation(id)
    cancelRewrite(id)
    await agent.deleteAnalysis(id)
  })
  h('analyses:rename', (_e, id: string, title: string) => agent.renameAnalysis(id, title))
  h('analyses:report', (_e, id: string) => agent.readReport(id))
  h('analyses:exportReport', async (_e, id: string, lang?: string) => {
    const report = lang ? await translate.readTranslation(id, lang) : await agent.readReport(id)
    const meta = agent.getMeta(id)
    if (!report || !meta) return null
    const w = win()
    const opts = {
      title: t('Save report'),
      defaultPath: `${meta.dumpName} - ${meta.title}${lang ? ` (${lang})` : ''}.md`.replace(
        /[<>:"/\\|?*]/g,
        '_'
      ),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    }
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    await fsp.writeFile(r.filePath, report, 'utf8')
    return r.filePath
  })
  h('analyses:exportSkillSuggestions', async (_e, id: string) => {
    const meta = agent.getMeta(id)
    const text = meta
      ? analysisSkillSuggestionsMarkdown(meta, await skillSuggestions.listSkillSuggestions())
      : null
    if (!meta || !text) return null
    const w = win()
    const opts = {
      title: t('Save skill suggestions'),
      defaultPath: `${meta.dumpName} - ${meta.title} - skill suggestions.md`.replace(
        /[<>:"/\\|?*]/g,
        '_'
      ),
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    }
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    await fsp.writeFile(r.filePath, text, 'utf8')
    return r.filePath
  })
  h('analyses:openWorkspace', async (_e, id: string) => {
    const meta = agent.getMeta(id)
    if (meta) await shell.openPath(join(meta.workspace))
  })
  h('analyses:previewPrompt', (_e, dumpId: string, kind: AgentKind, reportLanguage?: string) =>
    agent.previewSystemPrompt(dumpId, kind, reportLanguage)
  )

  // ---- tickets to the support team
  h('tickets:setup', (_e, id: string) => tickets.ticketSetup(id))
  h('tickets:rewrite', (_e, id: string, input: TicketRewriteInput) => rewriteDescription(id, input))
  h('tickets:cancelRewrite', (_e, id: string) => cancelRewrite(id))
  h('tickets:pickFiles', async () => {
    const w = win()
    const opts = {
      title: t('Attach files to the ticket'),
      properties: ['openFile' as const, 'multiSelections' as const]
    }
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? [] : r.filePaths
  })
  h('tickets:submit', (_e, id: string, input: TicketInput) => tickets.submitTicket(id, input))
  h('tickets:cancel', (_e, id: string) => tickets.cancelTicket(id))
  h('tickets:refresh', (_e, id: string) => tickets.refreshTickets(id))
  h('tickets:openInVos', (_e, caseNo: string) => tickets.openTicketInVos(String(caseNo)))

  // ---- report translations
  h('translations:list', (_e, id: string) => translate.listTranslations(id))
  h('translations:read', (_e, id: string, lang: string) => translate.readTranslation(id, lang))
  h('translations:start', (_e, id: string, lang: ReportLanguage) =>
    translate.startTranslation(id, lang)
  )
  h('translations:cancel', (_e, id: string) => translate.cancelTranslation(id))
  h('translations:delete', (_e, id: string, lang: string) => translate.deleteTranslation(id, lang))
}
