import assert from 'node:assert/strict'
import { asAccountProfile, profileUnlocksApp } from '../../shared/profile.js'
import { ApiError } from './http.js'
import { requireOperatingAccount } from './access.js'

const valid = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  title: 'Operator',
  company: 'Harbor Annex',
  website: 'harbor.example',
  industry: 'hospitality',
  companySize: '11-50',
  linkedin: 'https://www.linkedin.com/in/ada',
  x: '@ada_walks',
  usecase: 'walk',
  audience: 'organization',
  placeCount: '2-5',
  planNote: 'Walk the annex first',
}

const saved = asAccountProfile(valid)
assert.ok(saved)
assert.equal(saved.x, 'ada_walks')
assert.equal(saved.website.startsWith('https://harbor.example'), true)
assert.equal(saved.planNote, 'Walk the annex first')

assert.equal(asAccountProfile({ ...valid, company: '  ' }), null)
assert.equal(asAccountProfile({ ...valid, industry: 'radio' }), null)
assert.equal(asAccountProfile({ ...valid, planNote: 'x'.repeat(501) }), null)
assert.equal(asAccountProfile({ ...valid, website: 'localhost' }), null)
assert.equal(asAccountProfile({ ...valid, linkedin: 'https://evil-linkedin.com/in/ada' }), null)
assert.equal(asAccountProfile({ ...valid, x: 'has space' }), null)
assert.equal(asAccountProfile({ ...valid, website: '', linkedin: '', x: '', planNote: '' })?.company, 'Harbor Annex')

assert.equal(profileUnlocksApp(true, true), true)
assert.equal(profileUnlocksApp(true, false), false)
assert.equal(profileUnlocksApp(false, true), false)
assert.equal(profileUnlocksApp(null, null), false)
assert.equal(profileUnlocksApp(true, null), false)

process.env.COMP_EMAILS = 'operator-a@example.com,operator-b@example.com,operator-c@example.com'
assert.doesNotThrow(() => requireOperatingAccount('operator-a@example.com', 'profiles are limited to operating accounts'))
assert.doesNotThrow(() => requireOperatingAccount('operator-b@example.com', 'analytics is limited to operating accounts'))
assert.doesNotThrow(() => requireOperatingAccount('operator-c@example.com', 'profiles are limited to operating accounts'))
try {
  requireOperatingAccount('other@example.com', 'profiles are limited to operating accounts')
  assert.fail('a non-operating account should be refused')
} catch (error) {
  assert.ok(error instanceof ApiError)
  assert.equal(error.status, 403)
  assert.equal(error.message, 'profiles are limited to operating accounts')
}

console.log('profile checks passed')
