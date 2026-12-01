import assert from 'node:assert/strict'
import { base32Decode, base32Encode, generateBackupCode, generateTotpSecret, hotp, normalizeBackupCode, totpAt, totpMatches } from './totp.js'

const rfc = Buffer.from('12345678901234567890', 'ascii')
const vectors: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
]
for (const [time, code] of vectors) {
  assert.equal(totpAt(rfc, time, 8), code)
  assert.equal(totpAt(rfc, time, 6), code.slice(-6))
}

const secret = randomSecret()
const now = 1_700_000_000_000
const current = totpAt(secret, now / 1000)
assert.equal(totpMatches(secret, current, now), true)
assert.equal(totpMatches(secret, totpAt(secret, now / 1000 - 30), now), true)
assert.equal(totpMatches(secret, totpAt(secret, now / 1000 + 30), now), true)
assert.equal(totpMatches(secret, totpAt(secret, now / 1000 - 60), now), false)
assert.equal(totpMatches(secret, totpAt(secret, now / 1000 + 60), now), false)
assert.equal(totpMatches(secret, `${current.slice(0, 3)} ${current.slice(3)}`, now), true)
const neighbors = new Set([
  totpAt(secret, now / 1000 - 30),
  current,
  totpAt(secret, now / 1000 + 30),
])
const wrong = neighbors.has('000000') ? '111111' : '000000'
assert.equal(totpMatches(secret, wrong, now), false)

const encoded = generateTotpSecret()
assert.equal(base32Encode(base32Decode(encoded)), encoded)
assert.equal(normalizeBackupCode(' abcd-efgh '), 'ABCD-EFGH')
assert.equal(normalizeBackupCode('short'), null)
const backup = generateBackupCode()
assert.match(backup, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
assert.equal(hotp(secret, 1).length, 6)

function randomSecret(): Buffer {
  return base32Decode(generateTotpSecret())
}

console.log('totp checks passed')
