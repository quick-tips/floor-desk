// npm run release: publishes the Windows installer as a GitHub release of this repository, which
// installed copies update themselves from (README → Updates). Checks first what would otherwise
// ship a copy that cannot update, or a release that does not match the code:
//   - MAIN_VITE_UPDATE_TOKEN in .env: a fine-grained token that can read the releases, with time left
//   - package.json's version is above the latest release's
//   - the working tree is committed and master is pushed (GitHub tags the release on its master)
// Then it builds the installer and publishes it itself, not with electron-builder's --publish (which
// can start two publishers that both create the release, the second failing with HTTP 422): a
// draft release first, which installed copies do not see, then its files, then published at once,
// so no copy ever finds the release without its latest.yml. Notes from RELEASE_NOTES, if set.
// It publishes with GH_TOKEN, else the GitHub CLI's sign-in (gh auth token). The Release workflow
// (.github/workflows/release.yml) runs it on GitHub Actions.
//
// npm run nightly (--nightly): the same checks and build, but published as a prerelease of the
// version above the latest release, stamped with the date (1.0.3-nightly.20261212), without
// touching package.json. Installed copies update to it only with Settings → Updates → Nightly
// builds on (on by default in a copy installed from a nightly, src/main/updater.ts). Then it
// deletes the nightlies beyond the newest KEEP_NIGHTLIES, tags included. The Nightly
// workflow (.github/workflows/nightly.yml) runs it every night something changed. It never builds
// a second nightly from the same commits: when a nightly on GitHub was built from this floor-desk
// commit and agent-harness commit, it builds nothing and succeeds, unless --force (or
// NIGHTLY_FORCE=true, which the workflow's force sets).

/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript: no types to write */
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { request } from "node:https";
import { basename, join } from "node:path";
import { loadEnv } from "electron-vite";
import { parse as parseYaml } from "yaml";

const OWNER = 'quick-tips'
const REPO = 'floor-desk'
/** Fewer days left on the update token than this: make a new one before releasing. */
const MIN_TOKEN_DAYS = 30
/** Nightly builds kept on GitHub: publishing one deletes the older ones beyond this. */
const KEEP_NIGHTLIES = 3

const nightly = process.argv.includes('--nightly')
/** A nightly even when one was already built from the same commits. */
const force = process.argv.includes('--force') || process.env.NIGHTLY_FORCE === 'true'
const isNightlyTag = (tag) => /^v\d+\.\d+\.\d+-nightly\./.test(tag)

function fail(message) {
  console.error(`\n✗ ${message}\n`)
  process.exit(1)
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

const headers = (token) => ({
  accept: 'application/vnd.github+json',
  authorization: `Bearer ${token}`,
  'user-agent': `${REPO}-release`,
  'x-github-api-version': '2022-11-28'
})

/** A request to the repository's API. A dropped connection is tried again, up to 3 times, except
 *  for POST: creating something twice is worse than stopping. */
async function github(path, token, { method = 'GET', body } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(`https://api.github.com/repos/${OWNER}/${REPO}${path}`, {
        method,
        headers: { ...headers(token), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined
      })
    } catch (e) {
      const why = e.cause?.code ?? e.cause?.message ?? e.message
      if (method === 'POST' || attempt === 3)
        fail(`Could not reach GitHub (${method} ${path}): ${why}`)
      console.log(`GitHub connection dropped (${why}): trying ${method} ${path} again…`)
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt))
    }
  }
}

/** Runs a command, without blocking this process meanwhile (spawnSync would: then fetch cannot
 *  notice that GitHub closed its idle connection during a build of minutes, and the first request
 *  after it fails with write ECONNABORTED). */
function run(command) {
  console.log(`\n> ${command}`)
  return new Promise((resolve) => {
    spawn(command, { stdio: 'inherit', shell: true })
      .on('error', (e) => fail(`${command} could not start: ${e.message}`))
      .on('exit', (code) => (code === 0 ? resolve() : fail(`${command} failed.`)))
  })
}

/** Streams a file to a release (node:https, so a slow connection does not time out). */
function upload(releaseId, file, token) {
  const url = `https://uploads.github.com/repos/${OWNER}/${REPO}/releases/${releaseId}/assets?name=${encodeURIComponent(basename(file))}`
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'POST',
        headers: {
          ...headers(token),
          'content-type': 'application/octet-stream',
          'content-length': statSync(file).size
        }
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () =>
          res.statusCode < 300 ? resolve() : reject(new Error(`HTTP ${res.statusCode}: ${text}`))
        )
      }
    )
    req.on('error', reject)
    createReadStream(file).on('error', reject).pipe(req)
  })
}

/** [major, minor, patch] of a version or tag. */
const parts = (v) => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number)

/** True when version a is above b (major.minor.patch). */
function isAbove(a, b) {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

const packageVersion = JSON.parse(readFileSync('package.json', 'utf8')).version

// ---- the token built into the app, which it updates with
const updateToken = loadEnv('production').MAIN_VITE_UPDATE_TOKEN?.trim()
if (!updateToken) {
  fail(
    'No update token: put MAIN_VITE_UPDATE_TOKEN=<token> in .env, or on GitHub Actions in the\n' +
      '  repository secret of that name (README → Updates).\n' +
      '  Without one, the copies that install this version could never update themselves again.'
  )
}
if (!updateToken.startsWith('github_pat_')) {
  fail(
    'MAIN_VITE_UPDATE_TOKEN must be a fine-grained token (github_pat_…), limited to this repository\n' +
      '  with read-only Contents. A classic token would open all your repositories to anyone with the app.'
  )
}
const readCheck = await github('/releases?per_page=1', updateToken)
if (readCheck.status === 401) {
  fail('GitHub refused MAIN_VITE_UPDATE_TOKEN: it has expired or was revoked. Make a new one.')
}
if (!readCheck.ok) {
  fail(
    `MAIN_VITE_UPDATE_TOKEN cannot read ${OWNER}/${REPO}'s releases (HTTP ${readCheck.status}):\n` +
      '  give it access to this repository, with Contents: Read-only.'
  )
}
const expiresHeader = readCheck.headers.get('github-authentication-token-expiration')
if (expiresHeader) {
  const expires = new Date(expiresHeader.replace(' UTC', 'Z').replace(' ', 'T'))
  const days = Math.floor((expires.getTime() - Date.now()) / 86_400_000)
  if (days < MIN_TOKEN_DAYS) {
    fail(
      `MAIN_VITE_UPDATE_TOKEN expires in ${days} days (${expires.toDateString()}): make a new one first,\n` +
        '  or the copies that install this version stop updating then.'
    )
  }
  console.log(
    `Update token: reads ${OWNER}/${REPO}, expires ${expires.toDateString()} (${days} days).`
  )
} else {
  console.log(`Update token: reads ${OWNER}/${REPO}, never expires.`)
}

// ---- the token to publish with
let releaseToken =
  process.env.GITHUB_RELEASE_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN
if (!releaseToken) {
  try {
    releaseToken = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim()
  } catch {
    // no GitHub CLI, or not signed in
  }
}
if (!releaseToken) {
  fail(
    'Nothing to publish with: run `gh auth login`, or set GH_TOKEN to a token that can write to the repository.'
  )
}
if (releaseToken === updateToken) {
  fail(
    'MAIN_VITE_UPDATE_TOKEN must be a read-only token of its own, not the one releases are published with.'
  )
}

// ---- the version
const latest = await github('/releases/latest', releaseToken)
if (latest.status === 401)
  fail('GitHub refused the token to publish with (GH_TOKEN or gh auth token).')
if (!latest.ok && latest.status !== 404)
  fail(`Could not read the latest release (HTTP ${latest.status}).`)
/** The latest release's tag (GitHub's latest is never a prerelease, so never a nightly), or null. */
const latestTag = latest.ok ? (await latest.json()).tag_name : null
let version = packageVersion
if (nightly) {
  // The next release's version: the latest raised by a patch, or package.json's when that is higher
  // (raised by hand) or nothing is released yet. Then today's date, and .2, .3, … for another
  // nightly the same day.
  const [x, y, z] = latestTag ? parts(latestTag) : []
  const next = latestTag ? `${x}.${y}.${z + 1}` : null
  const base = next && !isAbove(packageVersion, next) ? next : parts(packageVersion).join('.')
  const d = new Date()
  const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('')
  const tags = new Set(
    git('ls-remote', '--tags', 'origin')
      .split('\n')
      .map((line) => line.split('\trefs/tags/')[1])
  )
  version = `${base}-nightly.${day}`
  for (let n = 2; tags.has(`v${version}`); n++) version = `${base}-nightly.${day}.${n}`
  console.log(`Version: ${version} (nightly; latest release ${latestTag ?? 'none'}).`)
} else if (latestTag) {
  if (!isAbove(version, latestTag)) {
    fail(
      `package.json's version ${version} must be above the latest release, ${latestTag}: raise it and commit.`
    )
  }
  console.log(`Version: ${version} (latest release ${latestTag}).`)
} else {
  console.log(`Version: ${version} (the first release).`)
}

async function api(method, path, body) {
  const r = await github(path, releaseToken, { method, body })
  if (!r.ok) fail(`GitHub refused ${method} ${path} (HTTP ${r.status}): ${await r.text()}`)
  return r.status === 204 ? null : r.json()
}

// ---- the code: the installer is built from the working tree, the tag goes on GitHub's master
if (git('status', '--porcelain'))
  fail('Commit or stash your changes first: the installer is built from the working tree.')
const head = git('rev-parse', 'HEAD')
const remoteMaster = git('ls-remote', 'origin', 'refs/heads/master').split(/\s/)[0]
if (remoteMaster !== head) {
  fail(
    'Check out master and push it first: GitHub tags the release on its master, which must be this commit.'
  )
}
/** The agent-harness built with it: the checkout beside this one (package.json's file:../agent-harness). */
let harness = 'unknown'
try {
  harness = git('-C', '../agent-harness', 'rev-parse', 'HEAD')
} catch {
  // no ../agent-harness checkout
}
/** The last line of a nightly's notes names the commits it was built from. */
const builtFrom = `built from floor-desk@${head} agent-harness@${harness}`
if (nightly && !force) {
  // Here, right before building, and not only in the workflow's check: a re-run of a failed run
  // that had already published, or npm run nightly on a computer, would publish the same again
  const same = (await api('GET', '/releases?per_page=100')).find(
    (r) => !r.draft && isNightlyTag(r.tag_name) && r.body?.includes(builtFrom)
  )
  if (same) {
    console.log(
      `\nNothing new: the nightly ${same.tag_name} was built from floor-desk ${head.slice(0, 7)} and\n` +
        `  agent-harness ${harness.slice(0, 7)} already, so none is built. --force builds another.\n`
    )
    process.exit(0)
  }
}
const tag = `v${version}`
const remoteTag = git('ls-remote', 'origin', `refs/tags/${tag}`).split(/\s/)[0]
if (remoteTag && remoteTag !== head) {
  fail(
    `The tag ${tag} is already on GitHub, on another commit: delete it there first\n` +
      `  (git push origin :refs/tags/${tag}), or raise the version.`
  )
}

// ---- build: the installer, its block map, and latest.yml, which installed copies check for updates
await run('npm run build')
// a nightly's version goes into the packaged app's package.json (what app.getVersion() reads and
// latest.yml says), not into ours
const versionArg = nightly ? ` -c.extraMetadata.version=${version}` : ''
await run(`npx electron-builder --win --publish never${versionArg}`)
const latestYml = join('dist', 'latest.yml')
const update = existsSync(latestYml) ? parseYaml(readFileSync(latestYml, 'utf8')) : null
if (update?.version !== version || !update.path) {
  fail(`electron-builder did not write ${latestYml} for ${version}.`)
}
const files = ['latest.yml', update.path, `${update.path}.blockmap`].map((f) => join('dist', f))
for (const file of files) if (!existsSync(file)) fail(`electron-builder did not make ${file}.`)

// ---- publish: a draft, its files, then published at once
/** A nightly's notes. Their last line names the commits it was built from: no other nightly is
 *  built from them (above, and the Nightly workflow's check). */
function nightlyNotes() {
  return [
    `Nightly build of \`master\` at ${head}, for testing. Installed copies update to it with ` +
      'Settings → Updates → Nightly builds on (on by default in a copy installed from a nightly).',
    ...(latestTag
      ? [
          `Changes since ${latestTag}: https://github.com/${OWNER}/${REPO}/compare/${latestTag}...${head}`
        ]
      : []),
    `<!-- ${builtFrom} -->`
  ].join('\n\n')
}
// a draft left by an earlier run that failed while uploading (for a nightly, any day's)
for (const old of await api('GET', '/releases?per_page=100')) {
  if (old.draft && (old.tag_name === tag || (nightly && isNightlyTag(old.tag_name))))
    await api('DELETE', `/releases/${old.id}`)
}
const draft = await api('POST', '/releases', {
  tag_name: tag,
  target_commitish: head,
  name: version,
  body: nightly ? nightlyNotes() : (process.env.RELEASE_NOTES?.trim() ?? ''),
  draft: true,
  prerelease: nightly
})
for (const file of files) {
  const mb = (statSync(file).size / 1_048_576).toFixed(1)
  console.log(`Uploading ${basename(file)} (${mb} MB)…`)
  await upload(draft.id, file, releaseToken).catch((e) =>
    fail(
      `Uploading ${basename(file)} failed: ${e.message}\n` +
        '  The release is still a draft, which installed copies do not see: run the release again.'
    )
  )
}
const release = await api('PATCH', `/releases/${draft.id}`, { draft: false })
if (!nightly) {
  console.log(
    `\n✓ Published ${version}: ${release.html_url}\n` +
      '  Installed copies download it the next time they start, or within 4 hours if they are open.'
  )
} else {
  console.log(
    `\n✓ Published nightly ${version}: ${release.html_url}\n` +
      '  Copies with Settings → Updates → Nightly builds on download it the next time they start, or\n' +
      '  within 4 hours if they are open.'
  )
  // only the newest KEEP_NIGHTLIES nightlies stay, this one among them: the others go, tags too
  const older = (await api('GET', '/releases?per_page=100'))
    .filter((r) => !r.draft && isNightlyTag(r.tag_name) && r.id !== release.id)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  for (const old of older.slice(KEEP_NIGHTLIES - 1)) {
    await api('DELETE', `/releases/${old.id}`)
    const r = await github(`/git/refs/tags/${old.tag_name}`, releaseToken, { method: 'DELETE' })
    // 422: the tag is gone already
    if (!r.ok && r.status !== 422) {
      fail(`GitHub refused to delete the tag ${old.tag_name} (HTTP ${r.status}): ${await r.text()}`)
    }
    console.log(`Deleted the older nightly ${old.tag_name}.`)
  }
}
