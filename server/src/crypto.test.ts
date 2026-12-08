import assert from 'node:assert/strict'

process.env.DATA_KEY = Buffer.alloc(32, 9).toString('base64')
process.env.HMAC_KEY = Buffer.alloc(32, 11).toString('base64')

const { clientIpHmac, decryptBytes, decryptJson, encryptBytes, encryptJson } = await import('./crypto.js')

// A value sealed for one row opens only for that row.
const sealed = encryptJson({ text: 'aa:bb:cc:dd:ee:01' }, 'plate:plate-a')
assert.deepEqual(decryptJson(sealed.payload, sealed.nonce, 'plate:plate-a'), { text: 'aa:bb:cc:dd:ee:01' })
assert.throws(() => decryptJson(sealed.payload, sealed.nonce, 'plate:plate-b'), /authenticate|unable/i)
assert.throws(() => decryptJson(sealed.payload, sealed.nonce), /authenticate|unable/i)
assert.equal(sealed.payload[0], 2, 'a sealed value carries its version byte')

// A value written before the purpose existed still opens the old way.
const legacy = encryptJson({ text: 'legacy' })
assert.equal(legacy.payload[0] !== 2, true)
assert.deepEqual(decryptJson(legacy.payload, legacy.nonce), { text: 'legacy' })
assert.deepEqual(decryptJson(legacy.payload, legacy.nonce, 'plate:plate-a'), { text: 'legacy' })

// One legacy payload in 256 starts with the version byte by chance. It still
// opens, and it is not mistaken for a sealed value.
let unlucky = encryptJson({ text: 'coincidence' })
for (let tries = 0; unlucky.payload[0] !== 2 && tries < 5000; tries += 1) unlucky = encryptJson({ text: 'coincidence' })
assert.equal(unlucky.payload[0], 2)
assert.deepEqual(decryptJson(unlucky.payload, unlucky.nonce, 'plate:plate-a'), { text: 'coincidence' })

const still = encryptBytes(new Uint8Array([1, 2, 3]), 'camera-still:camera-a')
assert.deepEqual([...decryptBytes(still.payload, still.nonce, 'camera-still:camera-a')], [1, 2, 3])
assert.throws(() => decryptBytes(still.payload, still.nonce, 'camera-still:camera-b'), /authenticate|unable/i)

// A session address is compared as an index and never stored as text.
assert.equal(clientIpHmac('203.0.113.9').equals(clientIpHmac('203.0.113.9')), true)
assert.equal(clientIpHmac('203.0.113.9').equals(clientIpHmac('203.0.113.10')), false)
assert.equal(clientIpHmac('203.0.113.9').length, 32)

console.log('crypto checks passed')
