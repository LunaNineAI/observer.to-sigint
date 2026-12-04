import assert from 'node:assert/strict'
import { parseSensor, serializeSensor } from '../../electron/sensorFile.js'
import { accountIdFromToken, afterUpload, groupScansByOrg, scansForToken } from '../../shared/driveSync.js'

const sealed = serializeSensor({ keep: true, apiUrl: 'https://observer.to', token: 'secret-token-value' }, 'boxed-token')
assert.equal(sealed.includes('secret-token-value'), false)
assert.equal(sealed.includes('"token"'), false)
const sealedParsed = parseSensor(sealed)
assert.equal(sealedParsed.tokenBox, 'boxed-token')
assert.equal(sealedParsed.legacyToken, '')
assert.equal(sealedParsed.keep, true)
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

console.log('drive sync checks passed')
