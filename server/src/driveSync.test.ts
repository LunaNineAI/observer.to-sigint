import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CatalogStore, RESIDENT_SWEEPS, testInterruptNextDiskWrite, type StoredScan } from '../../electron/catalog.js'
import { parseSensor, serializeSensor } from '../../electron/sensorFile.js'
import { accountIdFromToken, afterUpload, groupScansByOrg, scansForToken } from '../../shared/driveSync.js'

const sealed = serializeSensor({ keep: true, apiUrl: 'https://observer.to', token: 'secret-token-value' }, 'boxed-token')
assert.equal(sealed.includes('secret-token-value'), false)
assert.equal(sealed.includes('"token"'), false)
const sealedParsed = parseSensor(sealed)
assert.equal(sealedParsed.tokenBox, 'boxed-token')
assert.equal(sealedParsed.legacyToken, '')
assert.equal(sealedParsed.keep, true)
assert.equal(sealedParsed.sync, false)
assert.equal(parseSensor(JSON.stringify({ keep: false, apiUrl: '', sync: true })).sync, true)
const legacy = parseSensor(JSON.stringify({ keep: true, apiUrl: 'https://observer.to', token: 'plain-token' }))
assert.equal(legacy.legacyToken, 'plain-token')
assert.equal(legacy.tokenBox, '')

const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')
const accountA = '11111111-1111-4111-8111-111111111111'
const accountB = '22222222-2222-4222-8222-222222222222'
const tokenA = `${header}.${Buffer.from(JSON.stringify({ sub: accountA })).toString('base64url')}.sig`

assert.equal(accountIdFromToken(tokenA), accountA)
assert.equal(accountIdFromToken('not-a-token'), '')
assert.equal(accountIdFromToken(''), '')

const rejected = afterUpload(401)
assert.equal(rejected.keepRecording, true)
assert.equal(rejected.retry, false)
assert.equal(rejected.parkToken, true)

const offline = afterUpload('error')
assert.equal(offline.keepRecording, true)
assert.equal(offline.retry, true)
assert.equal(offline.parkToken, false)
assert.equal(afterUpload('timeout').retry, true)
assert.equal(afterUpload(503).parkToken, false)
assert.equal(afterUpload(503).retry, true)
assert.equal(afterUpload('skipped').retry, false)

const scans = [
  { scanId: 'a', accountId: accountA },
  { scanId: 'b', accountId: accountB },
  { scanId: 'c' },
]
assert.deepEqual(scansForToken(scans, accountA, accountA).map((scan) => scan.scanId), ['a', 'c'])
assert.deepEqual(scansForToken(scans, accountB, accountA).map((scan) => scan.scanId), ['b'])
assert.deepEqual(scansForToken(scans, '', accountA), [])
assert.deepEqual(scansForToken(scans, accountA, '').map((scan) => scan.scanId), ['a'])

const grouped = groupScansByOrg([
  { scanId: 'a', orgId: accountA },
  { scanId: 'b', orgId: accountB },
  { scanId: 'c', orgId: accountA },
  { scanId: 'd' },
])
assert.deepEqual(grouped.map((group) => group.orgId), [accountA, accountB, ''])
assert.deepEqual(grouped[0]?.scans.map((scan) => scan.scanId), ['a', 'c'])
assert.deepEqual(grouped[1]?.scans.map((scan) => scan.scanId), ['b'])
assert.deepEqual(grouped[2]?.scans.map((scan) => scan.scanId), ['d'])

function queuedScan(scanId: string, uploaded = false): StoredScan {
  return {
    scanId,
    observedAt: '2026-01-01T00:00:00.000Z',
    lat: null,
    lon: null,
    accuracy: null,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: null,
    speedMps: null,
    wifiOn: true,
    bluetoothOn: false,
    cellOn: false,
    networks: [],
    devices: [],
    cells: [],
    uploaded,
  }
}

const catalogDir = mkdtempSync(join(tmpdir(), 'observer-catalog-'))
try {
  const store = new CatalogStore(join(catalogDir, 'catalog.json'), join(catalogDir, 'journal.json'))
  store.enqueue([queuedScan('old', true), queuedScan('live')])
  store.saveCatalog(JSON.stringify({ foldedScanIds: ['old', 'ancient', 'live'], networks: [] }))
  const folded = JSON.parse(store.readCatalog()) as { foldedScanIds: string[] }
  assert.deepEqual(folded.foldedScanIds, ['live'])
  const queued = JSON.parse(store.readJournal()) as { scanId: string }[]
  assert.deepEqual(queued.map((scan) => scan.scanId), ['live'])
  store.enqueue([queuedScan('next')])
  store.saveCatalog(JSON.stringify({ foldedScanIds: ['live', 'next'], networks: [] }))
  store.markUploaded(['live'])
  await store.persist()
  const afterUploadIds = JSON.parse(store.readCatalog()) as { foldedScanIds: string[] }
  assert.deepEqual(afterUploadIds.foldedScanIds, ['next'])
  const afterUploadJournal = JSON.parse(store.readJournal()) as { scanId: string }[]
  assert.deepEqual(afterUploadJournal.map((scan) => scan.scanId), ['next'])
  store.saveCatalog(JSON.stringify({ foldedScanIds: ['live', 'next', 'ghost'], networks: [] }))
  const pruned = JSON.parse(store.readCatalog()) as { foldedScanIds: string[] }
  assert.deepEqual(pruned.foldedScanIds, ['next'])
  const quiet = new CatalogStore(join(catalogDir, 'quiet-catalog.json'), join(catalogDir, 'quiet-journal.json'))
  quiet.enqueue([queuedScan('sweep-a')])
  const head = quiet.head()
  const firstDelta = quiet.journalSince(head.epoch, 0)
  assert.equal(firstDelta.reset, false)
  assert.equal(Object.hasOwn(firstDelta, 'catalog'), false)
  assert.deepEqual(firstDelta.scans.map((scan) => scan.scanId), ['sweep-a'])
  const caughtUp = quiet.journalSince(head.epoch, firstDelta.cursor)
  assert.deepEqual(caughtUp.scans.map((scan) => scan.scanId), [])
  quiet.enqueue([queuedScan('sweep-b')])
  const nextDelta = quiet.journalSince(head.epoch, firstDelta.cursor)
  assert.deepEqual(nextDelta.scans.map((scan) => scan.scanId), ['sweep-b'])
  assert.equal(Object.hasOwn(nextDelta, 'catalog'), false)
  const epoch = quiet.revision
  quiet.replace('{"networks":[]}', '[]')
  const reset = quiet.journalSince(epoch, nextDelta.cursor)
  assert.equal(reset.reset, true)
  assert.equal(typeof reset.catalog, 'string')
  assert.equal(reset.epoch, epoch + 1)

  const pendingJournal = join(catalogDir, 'pending-journal.json')
  const pendingCatalog = join(catalogDir, 'pending-catalog.json')
  const pending = new CatalogStore(pendingCatalog, pendingJournal)
  pending.enqueue([queuedScan('pending')])
  const early = new CatalogStore(pendingCatalog, pendingJournal)
  assert.deepEqual(JSON.parse(early.readJournal()), [])
  await pending.persist()
  const late = new CatalogStore(pendingCatalog, pendingJournal)
  assert.deepEqual(JSON.parse(late.readJournal()).map((scan: { scanId: string }) => scan.scanId), ['pending'])
  const pendingDisk = readFileSync(pendingJournal, 'utf8')
  assert.equal(pendingDisk.trimStart().startsWith('['), false)
  assert.equal(pendingDisk.endsWith('\n'), true)
  assert.equal(statSync(pendingJournal).mode & 0o777, 0o600)

  const legacyJournal = join(catalogDir, 'legacy-journal.json')
  const legacyCatalog = join(catalogDir, 'legacy-catalog.json')
  writeFileSync(legacyJournal, JSON.stringify([queuedScan('legacy')]))
  const legacy = new CatalogStore(legacyCatalog, legacyJournal)
  assert.deepEqual(legacy.journalSince(legacy.head().epoch, 0).scans.map((scan) => scan.scanId), ['legacy'])
  legacy.enqueue([queuedScan('fresh')])
  await legacy.persist()
  const legacyDisk = readFileSync(legacyJournal, 'utf8')
  assert.equal(legacyDisk.trimStart().startsWith('['), false)
  assert.equal(legacyDisk.endsWith('\n'), true)
  const legacyReloaded = new CatalogStore(legacyCatalog, legacyJournal)
  assert.deepEqual(JSON.parse(legacyReloaded.readJournal()).map((scan: { scanId: string }) => scan.scanId), ['legacy', 'fresh'])

  const tornJournal = join(catalogDir, 'torn-journal.json')
  const tornCatalog = join(catalogDir, 'torn-catalog.json')
  writeFileSync(tornJournal, `${JSON.stringify(queuedScan('whole'))}\n{"scanId":"torn"`)
  const torn = new CatalogStore(tornCatalog, tornJournal)
  assert.deepEqual(torn.journalSince(torn.head().epoch, 0).scans.map((scan) => scan.scanId), ['whole'])

  const heldJournal = join(catalogDir, 'held-journal.json')
  const heldCatalog = join(catalogDir, 'held-catalog.json')
  const held = new CatalogStore(heldCatalog, heldJournal)
  held.enqueue([queuedScan('hold')])
  await held.persist()
  const heldBefore = readFileSync(heldJournal)
  held.markUploaded(['hold'])
  await held.persist()
  assert.deepEqual(readFileSync(heldJournal), heldBefore)
  const heldSidecar = `${heldJournal}.uploaded`
  assert.equal(readFileSync(heldSidecar, 'utf8').trim(), 'hold')
  assert.equal(statSync(heldSidecar).mode & 0o777, 0o600)
  const heldAgain = new CatalogStore(heldCatalog, heldJournal)
  assert.equal(heldAgain.unuploaded().length, 0)
  const heldSeen = JSON.parse(heldAgain.readJournal()) as { scanId: string; uploaded?: boolean }[]
  assert.equal(heldSeen[0]?.uploaded, true)

  const fatJournal = join(catalogDir, 'fat-journal.json')
  const fatCatalog = join(catalogDir, 'fat-catalog.json')
  const fat = new CatalogStore(fatCatalog, fatJournal)
  const fatScans = Array.from({ length: RESIDENT_SWEEPS + 8 }, (_, index) => {
    const scan = queuedScan(`fat-${index}`)
    scan.networks = [{ bssid: 'aa:bb:cc:dd:ee:ff' }]
    return scan
  })
  fat.enqueue(fatScans)
  await fat.persist()
  const oldest = fat.uploadBodies(1)
  assert.equal(oldest[0]?.scanId, 'fat-0')
  assert.equal(oldest[0]?.networks[0]?.bssid, 'aa:bb:cc:dd:ee:ff')
  assert.equal(fat.pendingCount(), RESIDENT_SWEEPS + 8)
  assert.match(readFileSync(fatJournal, 'utf8'), /aa:bb:cc:dd:ee:ff/)
  const fatHead = fat.head()
  const fatPage = fat.journalSince(fatHead.epoch, 0)
  assert.equal(fatPage.reset, false)
  assert.equal(fatPage.scans.length, RESIDENT_SWEEPS)
  assert.equal(fatPage.scans[0]?.networks[0]?.bssid, 'aa:bb:cc:dd:ee:ff')
  assert.ok(fatPage.cursor < fat.head().cursor)
  const fatRest = fat.journalSince(fatPage.epoch, fatPage.cursor)
  assert.equal(fatRest.scans.at(-1)?.scanId, `fat-${RESIDENT_SWEEPS + 7}`)
  const fatText = fat.readJournal()
  assert.equal(fatText.trimStart().startsWith('['), false)
  assert.match(fatText, /aa:bb:cc:dd:ee:ff/)
  fat.markUploaded(['fat-0'])
  fat.saveCatalog(JSON.stringify({ foldedScanIds: ['fat-0'], networks: [] }))
  await fat.persist()
  const kept = readFileSync(fatJournal, 'utf8')
  assert.equal(kept.includes('"scanId":"fat-0"'), false)
  assert.match(kept, /aa:bb:cc:dd:ee:ff/)
  assert.equal(fat.uploadBodies(1)[0]?.networks[0]?.bssid, 'aa:bb:cc:dd:ee:ff')
  assert.equal(fat.pendingCount(), RESIDENT_SWEEPS + 7)

  await quiet.persist()

  const raced = new CatalogStore(join(catalogDir, 'race-catalog.json'), join(catalogDir, 'race-journal.json'))
  raced.enqueue([queuedScan('first')])
  testInterruptNextDiskWrite(() => {
    raced.enqueue([queuedScan('second')])
  })
  await raced.persist()
  const racedDisk = readFileSync(join(catalogDir, 'race-journal.json'), 'utf8')
  assert.match(racedDisk, /first/)
  assert.match(racedDisk, /second/)

  const blocked = join(catalogDir, 'blocked')
  writeFileSync(blocked, 'not-a-directory')
  const broken = new CatalogStore(join(blocked, 'catalog.json'), join(blocked, 'journal.json'))
  broken.enqueue([queuedScan('nope')])
  await assert.rejects(broken.persist(), /The journal could not be written/)
} finally {
  rmSync(catalogDir, { recursive: true, force: true })
}

console.log('drive sync checks passed')
