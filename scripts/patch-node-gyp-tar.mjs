import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const installPath = join(root, 'node_modules/node-gyp/lib/install.js')
const marker = 'observer.tar8: extract the downloaded headers from a file'

const streamExtract = `            await pipeline(
              res.body,
              // content checksum
              new ShaSum((_, checksum) => {
                const filename = path.basename(release.tarballUrl).trim()
                contentShasums[filename] = checksum
                log.verbose('content checksum', filename, checksum)
              }),
              tar.extract({
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            )`

const fileExtract = `            // observer.tar8: extract the downloaded headers from a file.
            // tar 8 extract() returns a promise and is not a stream destination.
            const headerDir = await fs.mkdtemp(path.join(os.tmpdir(), 'node-gyp-tar-'))
            const headerTar = path.join(headerDir, 'headers.tar.gz')
            try {
              await pipeline(
                res.body,
                // content checksum
                new ShaSum((_, checksum) => {
                  const filename = path.basename(release.tarballUrl).trim()
                  contentShasums[filename] = checksum
                  log.verbose('content checksum', filename, checksum)
                }),
                createWriteStream(headerTar)
              )
              await tar.extract({
                file: headerTar,
                strip: 1,
                cwd: tarExtractDir,
                filter: isValid,
                onwarn
              })
            } finally {
              await fs.rm(headerDir, { recursive: true, force: true })
            }`

if (!existsSync(installPath)) {
  console.log('node-gyp is not installed; skipping the tar 8 extract patch.')
  process.exit(0)
}

const source = readFileSync(installPath, 'utf8')
if (source.includes(marker)) {
  console.log('node-gyp already extracts headers with tar 8 file mode.')
  process.exit(0)
}
if (!source.includes(streamExtract)) {
  console.error('node-gyp install.js does not contain the stream extract this patch replaces.')
  process.exit(1)
}
if (fileExtract.includes('preservePaths')) {
  console.error('node-gyp tar patch must not disable path checks.')
  process.exit(1)
}

const next = source.replace(streamExtract, fileExtract)
if (next === source || !next.includes(marker)) {
  console.error('node-gyp tar patch did not apply cleanly.')
  process.exit(1)
}
writeFileSync(installPath, next)
console.log('Patched node-gyp to extract Node headers with tar.extract({ file }).')
