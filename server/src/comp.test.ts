import assert from 'node:assert/strict'
import { COMP_EMAILS, entitledStatus, isCompEmail } from './comp.js'

assert.deepEqual([...COMP_EMAILS], [
  'operator-a@example.com',
  'operator-b@example.com',
  'operator-c@example.com',
])
assert.equal(isCompEmail('operator-a@example.com'), true)
assert.equal(isCompEmail(' operator-b@example.com '), true)
assert.equal(isCompEmail('operator-c@example.com'), true)
assert.equal(isCompEmail('other@example.com'), false)
assert.equal(entitledStatus('operator-a@example.com', null), 'active')
assert.equal(entitledStatus('operator-a@example.com', 'disputed'), 'active')
assert.equal(entitledStatus('operator-a@example.com', 'canceled'), 'active')
assert.equal(entitledStatus('operator-a@example.com', 'refunded'), 'active')
assert.equal(entitledStatus('operator-a@example.com', 'fraud_warning'), 'active')
assert.equal(entitledStatus('operator-a@example.com', 'past_due'), 'active')
assert.equal(entitledStatus('person@example.com', null), 'none')
assert.equal(entitledStatus('person@example.com', 'active'), 'active')
assert.equal(entitledStatus('person@example.com', 'past_due'), 'past_due')
assert.equal(entitledStatus(null, null), 'none')

console.log('comp checks passed')
