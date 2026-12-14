import { app, BrowserWindow, dialog, net } from "electron";
import { autoUpdater, type UpdateCheckResult } from "electron-updater";
import { isNightlyVersion, type UpdateStatus } from "../shared/types";
import { runningCount } from "./agent";
import { getJobs } from "./library";
import { cachedSettings } from "./settings";
import { broadcast, nowIso } from "./util";
import { t } from "../shared/i18n";

/**
 * The installed app updates itself from this private repository's GitHub releases, which
 * `npm run release` publishes (README → Updates), and with Settings → Updates → Nightly builds on,
 * from the nightlies `npm run nightly` publishes as prereleases too. It reads them with the
 * read-only token the build took from MAIN_VITE_UPDATE_TOKEN in .env.
 */
const OWNER = 'quick-tips'
const REPO = 'floor-desk'
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

let status: UpdateStatus = { version: app.getVersion(), state: 'idle' }
/** Why the last check failed, explained in the interface language when the status is asked for. */
let failure: Error | null = null
/** The version the restart dialog was shown for: once each. */
let offered: string | null = null
/** Settings → Updates → Nightly builds: update to nightlies too, not only to releases. */
let nightly = false
/** The last check's download while it runs: turning nightlies off cancels a nightly's. */
let download: UpdateCheckResult | null = null

function set(state: UpdateStatus['state'], extra: Partial<UpdateStatus> = {}): void {
  status = { version: status.version, state, checkedAt: status.checkedAt, ...extra }
  broadcast('update:changed')
}

const updateToken = (): string | undefined => import.meta.env.MAIN_VITE_UPDATE_TOKEN?.trim()

function whyOff(token: string | undefined): string | null {
  if (!app.isPackaged) return t('Development build: only the installed app updates itself.')
  if (!token) {
    return t('This copy was built without an update token, so it cannot check for updates.')
  }
  return null
}

/** One line for Settings, from electron-updater's errors (which carry stacks and response bodies). */
function explain(e: Error): string {
  const m = e.message ?? String(e)
  if (/\b401\b|Bad credentials/i.test(m)) {
    return t(
      'GitHub refused the update token (expired or revoked): install the next version by hand once.'
    )
  }
  if (/ERR_UPDATER_LATEST_VERSION_NOT_FOUND|\b404\b/.test(m)) {
    return t('No release found on GitHub, or the update token cannot read the repository.')
  }
  if (/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|net::ERR_/i.test(m)) {
    return t('GitHub could not be reached.')
  }
  return m.split('\n')[0].slice(0, 300)
}

/** The status, its explanation in the interface language of the moment. */
export function getUpdateStatus(): UpdateStatus {
  if (status.state === 'off') return { ...status, detail: whyOff(updateToken()) ?? undefined }
  if (status.state === 'error' && failure) return { ...status, detail: explain(failure) }
  return status
}

/** [major, minor, patch] of a version or tag. */
const parts = (v: string): number[] => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number)

/**
 * Whether the newest nightly on GitHub is above the latest release. electron-updater, allowed
 * prereleases, takes the newest prerelease even when a release came out after it, so it is allowed
 * them only then. A nightly is named for the release after the one it was built after, so it is
 * above a release only when its x.y.z is: 1.0.3-nightly.20261212 is below 1.0.3.
 */
async function nightlyIsNewest(token: string): Promise<boolean> {
  const r = await net.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases`, {
    headers: { accept: 'application/vnd.github+json', authorization: `token ${token}` },
    // a check waits for this: one that never ends would stop every check after it
    signal: AbortSignal.timeout(30_000)
  })
  // electron-updater's own check, which follows, says what is wrong
  if (!r.ok) return true
  const published = (
    (await r.json()) as { tag_name: string; draft: boolean; prerelease: boolean }[]
  ).filter((x) => !x.draft)
  const newestNightly = published.find((x) => x.prerelease)
  const latestRelease = published.find((x) => !x.prerelease)
  // either way electron-updater takes the only kind there is
  if (!newestNightly || !latestRelease) return true
  const [a, b] = [parts(newestNightly.tag_name), parts(latestRelease.tag_name)]
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

/** Checks for a newer version; one found downloads in the background. */
export async function checkForUpdates(): Promise<UpdateStatus> {
  if (['off', 'checking', 'downloading', 'ready'].includes(status.state)) return status
  set('checking')
  try {
    const token = updateToken() ?? ''
    autoUpdater.allowPrerelease = nightly && (await nightlyIsNewest(token).catch(() => true))
    const result = await autoUpdater.checkForUpdates()
    // null: electron-updater did not check, so no event ends 'checking'
    if (!result && status.state === 'checking') set('idle')
    const done = result?.downloadPromise
    if (done) {
      download = result
      // a failed download is reported by the 'error' event
      void done
        .catch(() => {})
        .finally(() => {
          if (download === result) download = null
        })
    }
  } catch {
    // the 'error' event has set the status
  }
  return status
}

/** Nightlies were turned off with one on its way or downloaded: it is not installed. */
const nightlyUnwanted = (): boolean =>
  !nightly &&
  (status.state === 'downloading' || status.state === 'ready') &&
  isNightlyVersion(status.newVersion ?? '')

/** Forgets a nightly downloaded: closing the app does not install it (the next update downloaded
 *  sets that back). */
function dropNightly(): void {
  autoUpdater.autoInstallOnAppQuit = false
  set('idle')
}

/**
 * Settings → Updates → Nightly builds changed. Turned off, a nightly on its way is cancelled and one
 * downloaded is not installed; a nightly running stays until the next release, which is above it.
 * Then it checks again.
 */
export async function setNightlyUpdates(on: boolean): Promise<void> {
  if (on === nightly) return
  nightly = on
  if (status.state === 'off') return
  if (nightlyUnwanted()) {
    const d = download
    d?.cancellationToken?.cancel()
    await d?.downloadPromise?.catch(() => {})
    // unless it finished first: then 'update-downloaded' has dropped it and checks again
    if (nightlyUnwanted()) dropNightly()
  }
  await checkForUpdates()
}

/** Quits, installs the downloaded version and starts it. */
export function installUpdate(): void {
  if (status.state === 'ready') autoUpdater.quitAndInstall(true, true)
}

/** Offers to restart into a downloaded version, saying what a restart would stop. */
async function offerRestart(version: string): Promise<void> {
  if (offered === version) return
  offered = version
  const analyses = runningCount()
  const jobs = getJobs().filter((j) => j.status === 'running').length
  const stops: string[] = []
  if (analyses) {
    stops.push(
      analyses === 1
        ? t('A running analysis stops: Continue resumes it afterwards.')
        : t('{n} running analyses stop: Continue resumes them afterwards.', { n: analyses })
    )
  }
  if (jobs) {
    stops.push(
      jobs === 1
        ? t('A running job stops (Jobs list).')
        : t('{n} running jobs stop (Jobs list).', { n: jobs })
    )
  }
  const opts = {
    type: 'info' as const,
    buttons: [t('Restart now'), t('Later')],
    defaultId: stops.length ? 1 : 0,
    cancelId: 1,
    message: t('FloorDesk {version} is ready to install', { version }),
    detail: [
      ...stops.map((s) => t('Restarting now: {what}', { what: s })),
      t('Later installs it when you close the app.')
    ].join('\n\n')
  }
  const w = BrowserWindow.getAllWindows()[0]
  const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)
  if (r.response === 0) installUpdate()
}

export function initUpdater(): void {
  const token = updateToken()
  const off = whyOff(token)
  if (off) {
    status = { version: status.version, state: 'off', detail: off }
    return
  }
  // `token` without `private: true`: with it, a GH_TOKEN or GITHUB_TOKEN set on the user's
  // computer (for something else) would be used instead
  autoUpdater.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO, token })
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  nightly = cachedSettings()?.nightlyUpdates ?? isNightlyVersion(app.getVersion())

  autoUpdater.on('checking-for-update', () => set('checking'))
  autoUpdater.on('update-not-available', () => set('current', { checkedAt: nowIso() }))
  autoUpdater.on('update-available', (info) =>
    set('downloading', { newVersion: info.version, percent: 0, checkedAt: nowIso() })
  )
  autoUpdater.on('download-progress', (p) => {
    const percent = Math.floor(p.percent)
    if (status.state === 'downloading' && percent !== status.percent) {
      set('downloading', { newVersion: status.newVersion, percent })
    }
  })
  autoUpdater.on('update-downloaded', (info) => {
    // nightlies were turned off while it downloaded
    if (!nightly && isNightlyVersion(info.version)) {
      dropNightly()
      void checkForUpdates()
      return
    }
    autoUpdater.autoInstallOnAppQuit = true
    set('ready', { newVersion: info.version })
    void offerRestart(info.version)
  })
  autoUpdater.on('error', (e) => {
    failure = e
    set('error', { detail: explain(e), checkedAt: nowIso() })
  })

  void checkForUpdates()
  setInterval(() => void checkForUpdates(), CHECK_EVERY_MS)
}
