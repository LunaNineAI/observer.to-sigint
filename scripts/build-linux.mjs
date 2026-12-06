import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import esbuild from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const env = { ...process.env }

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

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

const releaseDir = join(root, 'release')
mkdirSync(releaseDir, { recursive: true })
const source = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
const configPath = join(releaseDir, 'linux.yml')
writeFileSync(configPath, source.replace(/^\s*- macos\/addon\/build\/Release\/scanner\.node\n/m, ''))

run('npx', ['electron-builder', '--linux', 'deb', '--x64', '--arm64', '--config', configPath])

function packageArch(name) {
  if (/(amd64|x64)/.test(name)) return 'amd64'
  if (/(arm64|aarch64)/.test(name)) return 'arm64'
  return ''
}

const debs = readdirSync(releaseDir).filter((name) => name.endsWith('.deb'))
for (const arch of ['amd64', 'arm64']) {
  const matches = debs.filter((name) => packageArch(name) === arch)
  matches.sort((left, right) => statSync(join(releaseDir, right)).mtimeMs - statSync(join(releaseDir, left)).mtimeMs)
  const name = matches[0]
  if (!name) {
    console.error(`electron-builder did not write an ${arch} package`)
    process.exit(1)
  }
  const stable = join(releaseDir, `Observer.to_${arch}.deb`)
  const produced = join(releaseDir, name)
  if (produced !== stable) {
    rmSync(stable, { force: true })
    renameSync(produced, stable)
  }
  console.log(stable)
}
