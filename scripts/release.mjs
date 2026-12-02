// npm run release: publishes the Windows installer as a GitHub release of this repository, which
// installed copies update themselves from (README → Updates). Checks first what would otherwise
// ship a copy that cannot update, or a release that does not match the code:
//   - MAIN_VITE_UPDATE_TOKEN in .env: a fine-grained token that can read the releases, with time left
//   - package.json's version is above the latest release's
//   - the working tree is committed and master is pushed (GitHub tags the release on its master)
// It publishes with GH_TOKEN, else the GitHub CLI's sign-in (gh auth token). The Release workflow
// (.github/workflows/release.yml) runs it on GitHub Actions.

/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript: no types to write */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadEnv } from "electron-vite";

const OWNER = 'yudonglin'
const REPO = 'robot-log-analyzer'
/** Fewer days left on the update token than this: make a new one before releasing. */
const MIN_TOKEN_DAYS = 30

function fail(message) {
  console.error(`\n✗ ${message}\n`)
  process.exit(1)
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

function github(path, token) {
  return fetch(`https://api.github.com/repos/${OWNER}/${REPO}${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'user-agent': `${REPO}-release`,
      'x-github-api-version': '2022-11-28'
    }
  })
}

/** True when version a is above b (major.minor.patch). */
function isAbove(a, b) {
  const parts = (v) => v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map(Number)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))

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
if (latest.ok) {
  const { tag_name: latestTag } = await latest.json()
  if (!isAbove(version, latestTag)) {
    fail(
      `package.json's version ${version} must be above the latest release, ${latestTag}: raise it and commit.`
    )
  }
  console.log(`Version: ${version} (latest release ${latestTag}).`)
} else if (latest.status === 404) {
  console.log(`Version: ${version} (the first release).`)
} else {
  fail(`Could not read the latest release (HTTP ${latest.status}).`)
}

// ---- the code: the installer is built from the working tree, the tag goes on GitHub's master
if (git('status', '--porcelain'))
  fail('Commit or stash your changes first: the installer is built from the working tree.')
const remoteMaster = git('ls-remote', 'origin', 'refs/heads/master').split(/\s/)[0]
if (remoteMaster !== git('rev-parse', 'HEAD')) {
  fail(
    'Check out master and push it first: GitHub tags the release on its master, which must be this commit.'
  )
}

// ---- build and publish
const env = { ...process.env, GITHUB_RELEASE_TOKEN: releaseToken }
for (const command of ['npm run build', 'npx electron-builder --win --publish always']) {
  console.log(`\n> ${command}`)
  const r = spawnSync(command, { stdio: 'inherit', shell: true, env })
  if (r.status !== 0) fail(`${command} failed.`)
}
console.log(
  `\n✓ Published ${version}: https://github.com/${OWNER}/${REPO}/releases/tag/v${version}\n` +
    '  Installed copies download it the next time they start, or within 4 hours if they are open.'
)
