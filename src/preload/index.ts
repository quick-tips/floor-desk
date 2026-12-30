import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { RlaApi } from '../shared/api'

const inv = ipcRenderer.invoke.bind(ipcRenderer)

const api: RlaApi = {
  platform: process.platform === 'darwin' ? 'darwin' : 'win32',
  systemLanguages: (
    process.argv.find((a) => a.startsWith('--rla-languages='))?.slice('--rla-languages='.length) ??
    ''
  )
    .split(',')
    .filter(Boolean),
  pathForFile: (file) => webUtils.getPathForFile(file),

  getSettings: () => inv('settings:get'),
  saveSettings: (patch) => inv('settings:save', patch),
  setActiveLocation: (id) => inv('locations:setActive', id),
  saveLocation: (location) => inv('locations:save', location),
  deleteLocation: (id) => inv('locations:delete', id),
  agentDetect: (agent) => inv('agents:detect', agent),
  agentStatus: (agent) => inv('agents:status', agent),
  agentTest: (agent, p) => inv('agents:test', agent, p),
  agentModels: (agent, refresh) => inv('agents:models', agent, refresh),
  pickFolder: (title) => inv('dialog:folder', title),
  pickArchives: () => inv('dialog:archives'),
  confirm: (message, detail, okLabel) => inv('dialog:confirm', message, detail, okLabel),
  openPath: (p) => inv('shell:openPath', p),
  showItem: (p) => inv('shell:showItem', p),
  resolveLinks: (analysisId, targets) => inv('links:resolve', analysisId, targets),
  openLink: (analysisId, target, reveal) => inv('links:open', analysisId, target, reveal),
  updateStatus: () => inv('update:status'),
  checkForUpdates: () => inv('update:check'),
  installUpdate: () => inv('update:install'),
  phoneLinkStatus: () => inv('phone:status'),
  pairPhone: () => inv('phone:pair'),
  forgetPhone: (id) => inv('phone:forget', id),

  getLibrary: () => inv('library:get'),
  rescan: () => inv('library:rescan'),
  importPaths: (items, locationId) => inv('library:import', items, locationId),
  setDumpType: (id, typeId) => inv('library:setType', id, typeId),
  setDumpLocation: (id, locationId) => inv('library:setLocation', id, locationId),
  setDumpNotes: (id, notes) => inv('library:setNotes', id, notes),
  removeDump: (id, del) => inv('library:remove', id, del),
  unhideAll: () => inv('library:unhideAll'),
  exportDump: (id) => inv('library:export', id),
  listDumpMedia: (dumpId) => inv('media:list', dumpId),
  addDumpMedia: (dumpId, paths) => inv('media:add', dumpId, paths),
  removeDumpMedia: (dumpId, name) => inv('media:remove', dumpId, name),
  openDumpMediaFolder: (dumpId) => inv('media:openFolder', dumpId),
  getJobs: () => inv('jobs:get'),
  clearFinishedJobs: () => inv('jobs:clear'),
  cancelJob: (id) => inv('jobs:cancel', id),

  vosStatus: (locationId) => inv('vos:status', locationId),
  vosDetect: () => inv('vos:detect'),
  vosAppHasPassword: (server, user) => inv('vos:appHasPassword', server, user),
  vosProject: (server, protocol, locationId) => inv('vos:project', server, protocol, locationId),
  vosAppPrompt: () => inv('vosApp:getPrompt'),
  dismissVosAppPrompt: () => inv('vosApp:dismissPrompt'),
  addVosAppLocation: () => inv('vosApp:addLocation'),
  vosSetPassword: (locationId, password) => inv('vos:setPassword', locationId, password),
  vosTest: (input) => inv('vos:test', input),
  floorPicksHasPassword: (locationId) => inv('floorPicks:hasPassword', locationId),
  floorPicksSetPassword: (locationId, password) =>
    inv('floorPicks:setPassword', locationId, password),
  floorPicksTest: (input) => inv('floorPicks:test', input),
  getVosErrors: (dumpId) => inv('vos:getErrors', dumpId),
  fetchVosErrors: (dumpId, vin) => inv('vos:fetchErrors', dumpId, vin),
  openVosRaw: (dumpId) => inv('vos:openRaw', dumpId),
  vosRobots: (keyword, locationId) => inv('vos:robots', keyword, locationId),
  vosErrorRange: (query) => inv('vos:errorRange', query),
  vosDownloadErrorLog: (req) => inv('vos:downloadErrorLog', req),
  vosFleetRobots: (locationId) => inv('vos:fleetRobots', locationId),
  vosErrorMap: (query) => inv('vos:errorMap', query),
  vosFloorMap: (locationId) => inv('vos:floorMap', locationId),
  vosReadFloorMap: (locationId, ip) => inv('vos:readFloorMap', locationId, ip),
  vosEvents: (query) => inv('vos:events', query),
  vosExportEvents: (query) => inv('vos:exportEvents', query),
  vosLogModules: (target) => inv('vos:logModules', target),
  vosDownloadRobotLogs: (req) => inv('vos:downloadRobotLogs', req),

  timeZoneReport: (locationId) => inv('timeZones:get', locationId),
  checkTimeZones: (locationId, ips) => inv('timeZones:start', locationId, ips),
  stopTimeZoneCheck: (locationId) => inv('timeZones:stop', locationId),

  getRobotTypes: () => inv('robotTypes:get'),
  saveRobotType: (t) => inv('robotTypes:save', t),
  deleteRobotType: (id) => inv('robotTypes:delete', id),

  getSkill: () => inv('skill:get'),
  listSkillFiles: () => inv('skill:files'),
  readSkillFile: (rel) => inv('skill:read', rel),
  writeSkillFile: (rel, content) => inv('skill:write', rel, content),
  createSkillPath: (rel, isDir) => inv('skill:createPath', rel, isDir),
  renameSkillPath: (from, to) => inv('skill:renamePath', from, to),
  deleteSkillPath: (rel) => inv('skill:deletePath', rel),
  initSkill: () => inv('skill:init'),
  importSkill: (src, overwrite) => inv('skill:import', src, overwrite),
  installSkillToClaude: (overwrite) => inv('skill:installToClaude', overwrite),
  exportSkill: () => inv('skill:export'),
  revealSkill: () => inv('skill:reveal'),
  listSkillScripts: () => inv('skill:scripts'),
  runSkillScript: (rel, args) => inv('skill:runScript', rel, args),
  listSkillSuggestions: () => inv('skillSuggestions:list'),
  deleteSkillSuggestion: (id) => inv('skillSuggestions:delete', id),

  listAnalyses: () => inv('analyses:list'),
  getAnalysis: (id) => inv('analyses:get', id),
  createAnalysis: (input) => inv('analyses:create', input),
  sendFollowUp: (id, text) => inv('analyses:send', id, text),
  stopAnalysis: (id) => inv('analyses:stop', id),
  continueAnalysis: (id, opts) => inv('analyses:continue', id, opts),
  deleteAnalysis: (id) => inv('analyses:delete', id),
  renameAnalysis: (id, title) => inv('analyses:rename', id, title),
  readReport: (id) => inv('analyses:report', id),
  exportReport: (id, lang) => inv('analyses:exportReport', id, lang),
  exportSkillSuggestions: (id) => inv('analyses:exportSkillSuggestions', id),
  getReportTranslations: (id) => inv('translations:list', id),
  readReportTranslation: (id, lang) => inv('translations:read', id, lang),
  translateReport: (id, lang) => inv('translations:start', id, lang),
  cancelTranslation: (id) => inv('translations:cancel', id),
  deleteReportTranslation: (id, lang) => inv('translations:delete', id, lang),
  openWorkspace: (id) => inv('analyses:openWorkspace', id),
  previewSystemPrompt: (dumpId, agent, reportLanguage) =>
    inv('analyses:previewPrompt', dumpId, agent, reportLanguage),

  ticketSetup: (analysisId) => inv('tickets:setup', analysisId),
  rewriteTicketDescription: (analysisId, input) => inv('tickets:rewrite', analysisId, input),
  cancelTicketRewrite: (analysisId) => inv('tickets:cancelRewrite', analysisId),
  pickTicketFiles: () => inv('tickets:pickFiles'),
  submitTicket: (analysisId, input) => inv('tickets:submit', analysisId, input),
  cancelTicket: (analysisId) => inv('tickets:cancel', analysisId),
  refreshTickets: (analysisId) => inv('tickets:refresh', analysisId),
  listSiteTickets: (locationId) => inv('tickets:list', locationId),
  getSiteTicket: (ticketId) => inv('tickets:get', ticketId),
  downloadTicketFile: (file) => inv('tickets:downloadFile', file),
  openTicketInVos: (caseNo) => inv('tickets:openInVos', caseNo),

  listIssues: () => inv('issues:list'),
  createIssue: (input) => inv('issues:create', input),
  updateIssue: (id, patch) => inv('issues:update', id, patch),
  revertIssueChange: (id, entryId) => inv('issues:revert', id, entryId),
  restoreIssueVersion: (id, entryId) => inv('issues:restore', id, entryId),
  addIssueNote: (id, text) => inv('issues:addNote', id, text),
  deleteIssueNote: (id, noteId) => inv('issues:deleteNote', id, noteId),
  deleteIssue: (id) => inv('issues:delete', id),

  on: (channel, listener) => {
    const wrapped = (_e: Electron.IpcRendererEvent, ...args: unknown[]): void => listener(...args)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  }
}

contextBridge.exposeInMainWorld('api', api)
