import assert from 'node:assert/strict'
import { decideDemoQuery, type DemoStorage } from '../../src/demo.js'

function storedAfter(search: string, signedIn: boolean, stored: DemoStorage): DemoStorage {
  const decision = decideDemoQuery(search, signedIn)
  if (!decision.storage) return stored
  return decision.storage
}

const leaked = { demo: true, embed: true }

const iframe = decideDemoQuery('?demo=1&embed=1', false)
assert.equal(iframe.preview, true)
assert.equal(iframe.demo, true)
assert.equal(iframe.storage, null)
assert.deepEqual(storedAfter('?demo=1&embed=1', false, leaked), leaked)

const bare = decideDemoQuery('', false)
assert.equal(bare.preview, false)
assert.equal(bare.demo, false)
assert.deepEqual(storedAfter('', false, leaked), { demo: false, embed: false })

const sample = decideDemoQuery('?demo=1', false)
assert.equal(sample.preview, false)
assert.equal(sample.demo, true)
assert.deepEqual(storedAfter('?demo=1', false, leaked), { demo: true, embed: false })

const signedIn = decideDemoQuery('?demo=1', true)
assert.equal(signedIn.preview, false)
assert.equal(signedIn.demo, false)
assert.deepEqual(signedIn.storage, { demo: false, embed: false })

const signedPreview = decideDemoQuery('?demo=1&embed=1', true)
assert.equal(signedPreview.preview, true)
assert.equal(signedPreview.demo, true)
assert.equal(signedPreview.storage, null)

console.log('demo checks passed')
