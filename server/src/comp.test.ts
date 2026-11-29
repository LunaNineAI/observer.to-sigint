import assert from 'node:assert/strict'
import { COMP_EMAILS, entitledPlan, entitledStatus, isCompEmail } from './comp.js'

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
assert.equal(entitledPlan('operator-a@example.com', null, 'free', 1).plan, 'team')
assert.equal(entitledPlan('operator-a@example.com', 'canceled', null, 1).seats >= 25, true)
assert.equal(entitledPlan('person@example.com', 'active', 'free', 1).plan, 'pro')
assert.equal(entitledPlan('person@example.com', 'active', 'team', 4).seats, 4)
assert.equal(entitledPlan('person@example.com', 'canceled', 'team', 4).plan, 'free')

console.log('comp checks passed')
