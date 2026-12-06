// Stage and check the Windows desktop release before anything is published.
//
//   cd electron-app
//   npm run build:win -- --publish never
//   node scripts/stage-release.mjs <out-dir>
//
// Copies latest.yml, the installer and its .blockmap from dist/ into <out-dir>
// under the names latest.yml points at (electron-builder writes
// "ClickGroup POS Setup 1.0.3.exe" on disk but "ClickGroup-POS-Setup-1.0.3.exe"
// in latest.yml). Stops with an error — and stages nothing — unless:
//   - dist/win-unpacked/resources/app-update.yml says provider github, owner
//     miraann, repo clickgroup-releases (where installed copies will update from)
//   - latest.yml's version is package.json's version (and EXPECT_VERSION's, if set)
//   - latest.yml's sha512 and size match the installer
//   - the .blockmap exists and is a valid electron-builder blockmap
//   - the packaged Electron is 44.x: both the installed electron package and the
//     version stamped in the shipped exe (signAndEditExecutable is false, so the
//     exe is Electron's own binary, unchanged — if that ever changes, so must
//     this check)
//
// Used by .github/workflows/desktop-release.yml. Windows only (reads the exe's
// version through PowerShell).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const UPDATE_SOURCE = { provider: 'github', owner: 'miraann', repo: 'clickgroup-releases' }
const ELECTRON_MAJOR = 44

const require = createRequire(import.meta.url)
const yaml = require('js-yaml') // electron-updater's dependency, so always installed here

function fail(message) {
  console.error(`::error::${message}`)
  process.exit(1)
}

if (!process.argv[2]) fail('usage: node scripts/stage-release.mjs <out-dir>')
const outDir = path.resolve(process.argv[2])
const appDir = process.env.APP_DIR
  ? path.resolve(process.env.APP_DIR)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(appDir, 'dist')
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const readYaml = file => yaml.load(fs.readFileSync(file, 'utf8'))
const sha512 = buf => createHash('sha512').update(buf).digest('base64')

const problems = []
const check = (ok, message) => {
  if (!ok) problems.push(message)
}

// ── Version ──────────────────────────────────────────────────────────────────
const pkg = readJson(path.join(appDir, 'package.json'))
const version = pkg.version
if (process.env.EXPECT_VERSION && process.env.EXPECT_VERSION !== version) {
  fail(`package.json says ${version}, the workflow expected ${process.env.EXPECT_VERSION}`)
}

// ── latest.yml + installer ───────────────────────────────────────────────────
const latestFile = path.join(dist, 'latest.yml')
if (!fs.existsSync(latestFile)) fail('dist/latest.yml is missing (was the NSIS installer built?)')
const latest = readYaml(latestFile)
const exeName = latest?.path
if (typeof exeName !== 'string' || !exeName.endsWith('.exe')) fail(`latest.yml has no installer path (${exeName})`)
check(latest.version === version, `latest.yml version is ${latest.version}, package.json is ${version}`)
check(exeName.includes(version), `latest.yml installer name ${exeName} does not contain ${version}`)
check(
  Array.isArray(latest.files) && latest.files.length === 1 && latest.files[0].url === exeName,
  `latest.yml must list exactly one file, ${exeName}`,
)

// electron-builder writes the installer with spaces; latest.yml (and the release)
// use dashes.
const onDisk = fs.readdirSync(dist).filter(f => f.endsWith('.exe') && f.replace(/ /g, '-') === exeName)
if (onDisk.length !== 1) fail(`expected one installer in dist/ for ${exeName}, found ${onDisk.length}`)
const exeSrc = path.join(dist, onDisk[0])
const mapSrc = `${exeSrc}.blockmap`
if (!fs.existsSync(mapSrc)) fail(`${onDisk[0]}.blockmap is missing`)

const exe = fs.readFileSync(exeSrc)
const exeSha = sha512(exe)
check(latest.sha512 === exeSha, 'latest.yml sha512 does not match the installer')
check(latest.files?.[0]?.sha512 === exeSha, 'latest.yml files[0].sha512 does not match the installer')
check(
  Number(latest.files?.[0]?.size) === exe.length,
  `latest.yml size is ${latest.files?.[0]?.size}, installer is ${exe.length} bytes`,
)

try {
  const blockmap = JSON.parse(gunzipSync(fs.readFileSync(mapSrc)).toString('utf8'))
  check(Array.isArray(blockmap.files) && blockmap.files.length > 0, 'the .blockmap lists no files')
} catch (e) {
  problems.push(`the .blockmap is not a valid blockmap: ${e.message}`)
}

// ── Where installed copies will look for updates ─────────────────────────────
const updateFile = path.join(dist, 'win-unpacked', 'resources', 'app-update.yml')
if (!fs.existsSync(updateFile)) {
  problems.push('dist/win-unpacked/resources/app-update.yml is missing')
} else {
  const update = readYaml(updateFile)
  for (const [key, want] of Object.entries(UPDATE_SOURCE)) {
    check(update?.[key] === want, `app-update.yml ${key} is "${update?.[key]}", expected "${want}"`)
  }
}

// ── Electron version ─────────────────────────────────────────────────────────
const electronVersion = readJson(path.join(appDir, 'node_modules', 'electron', 'package.json')).version
check(
  Number(electronVersion.split('.')[0]) === ELECTRON_MAJOR,
  `installed Electron is ${electronVersion}, expected ${ELECTRON_MAJOR}.x`,
)
const shippedExe = path.join(dist, 'win-unpacked', `${pkg.build.productName}.exe`)
let stamped = '(unreadable)'
try {
  stamped = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '(Get-Item -LiteralPath $env:SHIPPED_EXE).VersionInfo.ProductVersion',
    ],
    { env: { ...process.env, SHIPPED_EXE: shippedExe }, encoding: 'utf8' },
  ).trim()
} catch (e) {
  problems.push(`could not read the version of ${shippedExe}: ${e.message}`)
}
check(
  stamped === electronVersion,
  `the shipped exe says Electron ${stamped}, the installed package is ${electronVersion}`,
)

if (problems.length) {
  for (const p of problems) console.error(`::error::${p}`)
  fail(`${problems.length} check(s) failed; nothing was staged`)
}

// ── Stage under the names latest.yml uses ────────────────────────────────────
if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) fail(`${outDir} is not empty`)
fs.mkdirSync(outDir, { recursive: true })
const staged = { 'latest.yml': latestFile, [exeName]: exeSrc, [`${exeName}.blockmap`]: mapSrc }
for (const [name, src] of Object.entries(staged)) fs.copyFileSync(src, path.join(outDir, name))
if (sha512(fs.readFileSync(path.join(outDir, exeName))) !== exeSha) fail('the staged installer differs from the build')

const lines = [
  `Desktop ${version} — Electron ${electronVersion} — updates from ${UPDATE_SOURCE.owner}/${UPDATE_SOURCE.repo}`,
  ...Object.keys(staged).map(name => `  ${name}  ${fs.statSync(path.join(outDir, name)).size} bytes`),
  `  installer sha512 ${exeSha}`,
]
console.log(lines.join('\n'))
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['```', ...lines, '```', ''].join('\n'))
}
