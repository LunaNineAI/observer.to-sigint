import assert from 'node:assert/strict'
import { packScanBatches, SCAN_BATCH_BYTES, SCAN_BATCH_COUNT } from '../../shared/scanBatch.js'

function scan(bytes: number, id: number): { id: number; pad: string } {
  return { id, pad: 'x'.repeat(bytes) }
}

function body(batch: { id: number; pad: string }[]): string {
  return JSON.stringify({ scans: batch })
}

const small = Array.from({ length: SCAN_BATCH_COUNT + 5 }, (_, index) => scan(20, index))
const packedSmall = packScanBatches(small, body)
assert.equal(packedSmall.length, 2)
assert.equal(packedSmall[0].length, SCAN_BATCH_COUNT)
assert.equal(packedSmall[1].length, 5)

const heavy = Array.from({ length: 12 }, (_, index) => scan(1_100_000, index))
const packedHeavy = packScanBatches(heavy, body)
assert.ok(packedHeavy.length > 2)
assert.ok(packedHeavy.every((batch) => batch.length <= SCAN_BATCH_COUNT))
assert.ok(packedHeavy.every((batch) => Buffer.byteLength(body(batch)) <= SCAN_BATCH_BYTES))
assert.equal(packedHeavy.flat().length, heavy.length)

console.log('scan batch checks passed')
