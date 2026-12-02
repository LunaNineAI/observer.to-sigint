import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env }
const releaseBuild = process.argv.includes('--release')

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function capture(command, args) {
  return spawnSync(command, args, { cwd: root, env, encoding: 'utf8' })
}

function developerIdName() {
  const named = process.env.CSC_NAME?.trim()
  if (named) return named
  const listed = capture('security', ['find-identity', '-v', '-p', 'codesigning'])
  const match = (listed.stdout || '').match(/"(Developer ID Application:[^"]+)"/)
  return match?.[1] ?? ''
}

function requireReleaseCredentials() {
  const team = process.env.APPLE_TEAM_ID?.trim()
  const apiKey = Boolean(
    process.env.APPLE_API_KEY?.trim()
    && process.env.APPLE_API_KEY_ID?.trim()
    && process.env.APPLE_API_ISSUER?.trim(),
  )
  const appleId = Boolean(process.env.APPLE_ID?.trim() && process.env.APPLE_APP_SPECIFIC_PASSWORD?.trim())
  if (!team || (!apiKey && !appleId)) {
    console.error('mac:release needs APPLE_TEAM_ID and either an App Store Connect API key (APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER) or APPLE_ID plus APPLE_APP_SPECIFIC_PASSWORD.')
    process.exit(1)
  }
  const hasCertificate = Boolean(process.env.CSC_LINK?.trim() && process.env.CSC_KEY_PASSWORD?.trim()) || Boolean(developerIdName())
  if (!hasCertificate) {
    console.error('mac:release needs a Developer ID Application certificate in the login keychain, or CSC_LINK and CSC_KEY_PASSWORD.')
    process.exit(1)
  }
}

function apiKeyPath() {
  const key = process.env.APPLE_API_KEY?.trim() ?? ''
  if (!key) return ''
  if (existsSync(key)) return key
  if (!key.includes('PRIVATE KEY')) return key
  const path = join(root, 'release', 'AuthKey.p8')
  writeFileSync(path, key.endsWith('\n') ? key : `${key}\n`, { mode: 0o600 })
  return path
}

function stapleDmg(dmg) {
  const identity = developerIdName()
  if (!identity) {
    console.error('Could not find a Developer ID Application identity to sign the disk image.')
    process.exit(1)
  }
  run('codesign', ['--sign', identity, '--timestamp', dmg])
  const submit = ['notarytool', 'submit', dmg, '--wait', '--team-id', process.env.APPLE_TEAM_ID]
  if (process.env.APPLE_API_KEY?.trim()) {
    submit.push(
      '--key', apiKeyPath(),
      '--key-id', process.env.APPLE_API_KEY_ID,
      '--issuer', process.env.APPLE_API_ISSUER,
    )
  } else {
    submit.push('--apple-id', process.env.APPLE_ID, '--password', process.env.APPLE_APP_SPECIFIC_PASSWORD)
  }
  run('xcrun', submit)
  run('xcrun', ['stapler', 'staple', dmg])
}

if (releaseBuild) requireReleaseCredentials()

run('npx', ['tsc', '-p', 'electron', '--noEmit'])

await esbuild.build({
  entryPoints: [join(root, 'electron/main.ts')],
  outfile: join(root, 'electron/dist/main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
})

await esbuild.build({
  entryPoints: [join(root, 'electron/preload.ts')],
  outfile: join(root, 'electron/dist/preload.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
})

const resources = join(root, 'build-resources')
mkdirSync(resources, { recursive: true })
const ca = join(root, 'certs/ca.crt')
if (existsSync(ca)) cpSync(ca, join(resources, 'ca.crt'))

if (!existsSync(join(root, 'macos/addon/node_modules/node-addon-api'))) {
  run('npm', ['install', '--prefix', 'macos/addon'])
}
rmSync(join(root, 'macos/addon/build'), { recursive: true, force: true })
run('node', ['scripts/patch-node-gyp-tar.mjs'])
run('npx', ['@electron/rebuild', '--module-dir', 'macos/addon', '-w', 'scanner'])

const releaseDir = join(root, 'release')
mkdirSync(releaseDir, { recursive: true })
let configPath = join(root, 'electron-builder.yml')
if (releaseBuild) {
  const source = readFileSync(configPath, 'utf8')
  if (!source.includes('notarize: false')) {
    console.error('electron-builder.yml is missing the notarize: false switch.')
    process.exit(1)
  }
  configPath = join(releaseDir, 'mac-release.yml')
  writeFileSync(configPath, source.replace(
    'notarize: false',
    `notarize:\n    teamId: ${process.env.APPLE_TEAM_ID}`,
  ))
}

const builderArgs = ['electron-builder', '--mac', 'dir', '--config', configPath]
if (!releaseBuild) {
  // Ad-hoc signatures have no Team ID. Hardened runtime otherwise rejects
  // Electron Framework because each nested binary is a different identity.
  builderArgs.push(
    '-c.mac.identity=-',
    '-c.mac.entitlements=electron/entitlements.mac.adhoc.plist',
    '-c.mac.entitlementsInherit=electron/entitlements.mac.adhoc.plist',
  )
}
run('npx', builderArgs)

const macDir = readdirSync(releaseDir).find((name) => name.startsWith('mac'))
if (!macDir) throw new Error('electron-builder did not write a mac app directory')
const app = join(releaseDir, macDir, 'Observer.to.app')
const packed = capture('npx', ['@electron/asar', 'list', join(app, 'Contents/Resources/app.asar')])
const packedFiles = new Set((packed.stdout || '').split('\n'))
if (packed.status !== 0 || !packedFiles.has('/dist/index.html')) {
  console.error(packed.stderr || 'The packaged app is missing dist/index.html')
  process.exit(1)
}

const staging = join(releaseDir, 'dmg-staging')
rmSync(staging, { recursive: true, force: true })
mkdirSync(staging)
// ditto keeps the framework symlinks relative. fs.cp turns them into absolute
// paths back to the build folder, and the packaged app then crashes on open.
run('ditto', [app, join(staging, 'Observer.to.app')])
symlinkSync('/Applications', join(staging, 'Applications'))
const dmg = join(releaseDir, 'Observer.to.dmg')
run('hdiutil', ['create', '-volname', 'Observer.to', '-srcfolder', staging, '-ov', '-format', 'UDZO', dmg])
rmSync(staging, { recursive: true, force: true })
if (releaseBuild) stapleDmg(dmg)
console.log(dmg)
