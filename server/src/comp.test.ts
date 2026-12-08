import assert from 'node:assert/strict'
import { compEmails, entitledPlan, entitledStatus, isCompEmail } from './comp.js'

process.env.COMP_EMAILS = 'operator-a@example.com, operator-b@example.com, operator-c@example.com'
assert.deepEqual(compEmails(), [
  'operator-a@example.com',
  'operator-b@example.com',
  'operator-c@example.com',
])
assert.equal(isCompEmail('Operator-A@example.com'), true)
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
assert.equal(entitledPlan('operator-a@example.com', null, 'free', 1).legacy, true)
assert.equal(entitledPlan('operator-a@example.com', 'canceled', null, 1).seats >= 25, true)
assert.equal(entitledPlan('person@example.com', 'active', 'free', 1).plan, 'pro')
assert.equal(entitledPlan('person@example.com', 'active', 'free', 1).legacy, false)
assert.equal(entitledPlan('person@example.com', 'active', 'team', 4).seats, 4)
assert.equal(entitledPlan('person@example.com', 'active', 'team', 4).legacy, true)
assert.equal(entitledPlan('person@example.com', 'active', 'team', 4, 9, 9).operatorQuantity, 0)
const pro = entitledPlan('person@example.com', 'active', 'pro', 1, 2, 4)
assert.equal(pro.operatorQuantity, 2)
assert.equal(pro.viewerAddonQuantity, 4)
assert.equal(pro.legacy, false)
assert.equal(entitledPlan('person@example.com', 'canceled', 'team', 4).plan, 'free')

process.env.COMP_EMAILS = ''
assert.deepEqual(compEmails(), [])
assert.equal(isCompEmail('operator-a@example.com'), false)
process.env.COMP_EMAILS = ' , not-an-email , operator-a@example.com, operator-a@example.com '
assert.deepEqual(compEmails(), ['operator-a@example.com'])

console.log('comp checks passed')
