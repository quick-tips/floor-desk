import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { electronApp, is } from '@electron-toolkit/utils'
import { stopAll } from './agent'
import { watchWindowShortcuts } from './devtools'
import { registerIpc } from './ipc'
import { cancelAllJobs, rescan } from './library'
import { registerMediaScheme, serveMedia } from './media'
import { initPhoneLink } from './phone/server'
import { getRobotTypes } from './robotTypes'
import { getSettings, systemLanguages } from './settings'
import { prepareSkill } from './skill'
import { initVos, refreshLocationProjects } from './vos'
import { initVosAppWatch } from './vosAppWatch'
import { cancelAllRewrites } from './ticketRewrite'
import { cancelAll as cancelTranslations } from './translate'
import { initUpdater } from './updater'

// Optional separate profile (settings, skill, analyses) - handy for testing: RLA_USER_DATA=C:\tmp\rla npm run dev
if (process.env.RLA_USER_DATA) app.setPath('userData', process.env.RLA_USER_DATA)

// dumps' photos and videos (rla-media:), registered before the app is ready as Electron requires
registerMediaScheme()

function createWindow(): void {
  const isMac = process.platform === 'darwin'
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: 'FloorDesk',
    autoHideMenuBar: true,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 18 },
          vibrancy: 'sidebar' as const,
          visualEffectState: 'active' as const
        }
      : {
          backgroundColor: '#f5f5f7'
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // for the interface language when Settings leaves it to the system (see preload)
      additionalArguments: [`--rla-languages=${systemLanguages().join(',')}`]
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // Links inside rendered reports must not navigate the app window.
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow.webContents.getURL()) {
      e.preventDefault()
      if (/^https?:/i.test(url)) shell.openExternal(url)
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(async () => {
  // electron-builder.yml's appId, which keeps the app's former name (see there)
  electronApp.setAppUserModelId('com.robotloganalyzer.app')

  app.on('browser-window-created', (_, window) => {
    watchWindowShortcuts(window)
  })

  // Prepare the bundled robot-log-diagnosis skill (in packaged builds, seed/sync userData from
  // extraResources; in dev, uses skills/robot-log-diagnosis directly), then seed robot types.
  await getSettings()
  await prepareSkill()
  await getRobotTypes()

  registerIpc()
  serveMedia()
  initVos()
  initPhoneLink()
  createWindow()
  initVosAppWatch()
  void refreshLocationProjects()
  initUpdater()

  void rescan()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  stopAll()
  cancelTranslations()
  cancelAllRewrites()
  cancelAllJobs() // an export's tar would keep running after the app on Windows
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
