import assert from 'node:assert/strict'
import { destroyedObject, livePage, useLive } from './liveWindow.js'

const live = { isDestroyed: () => false, shown: 0 }
const gone = { isDestroyed: () => true, shown: 0 }

assert.equal(livePage(null), null)
assert.equal(livePage(undefined), null)
assert.equal(livePage(gone), null)
assert.equal(livePage(live), live)
assert.equal(livePage({ isDestroyed: () => { throw new TypeError('Object has been destroyed') } }), null)
assert.throws(() => livePage({ isDestroyed: () => { throw new Error('location unavailable') } }))

let calls = 0
useLive(null, () => { calls += 1 })
useLive(gone, () => { calls += 1 })
useLive(live, (page) => {
  calls += 1
  page.shown += 1
})
assert.equal(calls, 1)
assert.equal(live.shown, 1)

useLive(live, () => { throw new TypeError('Object has been destroyed') })
assert.throws(() => useLive(live, () => { throw new Error('show failed') }))
assert.equal(destroyedObject(new TypeError('Object has been destroyed')), true)
assert.equal(destroyedObject(new Error('show failed')), false)
