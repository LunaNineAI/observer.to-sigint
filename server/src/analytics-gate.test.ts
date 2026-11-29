import assert from 'node:assert/strict'
import {
  analyticsHost,
  cookieWithout,
  publicAnalyticsPath,
  signAnalyticsCookie,
  verifyAnalyticsCookie,
} from '../../scripts/analytics-gate.mjs'

assert.equal(analyticsHost('analytics.observer.to'), true)
assert.equal(analyticsHost('analytics.observer.to:443'), true)
assert.equal(analyticsHost('Analytics.observer.to, observer.to'), true)
assert.equal(analyticsHost('observer.to'), false)

assert.equal(publicAnalyticsPath('GET', '/o.js'), true)
assert.equal(publicAnalyticsPath('HEAD', '/o.js'), true)
assert.equal(publicAnalyticsPath('POST', '/o'), true)
assert.equal(publicAnalyticsPath('OPTIONS', '/o'), true)
assert.equal(publicAnalyticsPath('GET', '/o'), false)
assert.equal(publicAnalyticsPath('GET', '/login'), false)
assert.equal(publicAnalyticsPath('GET', '/api/websites'), false)
assert.equal(publicAnalyticsPath('POST', '/share'), false)

const secret = 'test-secret'
const now = Date.parse('2026-11-29T12:00:00Z')
const token = signAnalyticsCookie('user-1', secret, now)
assert.equal(verifyAnalyticsCookie(token, secret, now), 'user-1')
assert.equal(verifyAnalyticsCookie(token, 'other-secret', now), null)
assert.equal(verifyAnalyticsCookie(token, secret, now + 13 * 60 * 60 * 1000), null)
assert.equal(verifyAnalyticsCookie(`${token}x`, secret, now), null)
assert.equal(verifyAnalyticsCookie('', secret, now), null)

assert.equal(cookieWithout('obs_analytics=abc; umami.session=keep', 'obs_analytics'), 'umami.session=keep')
assert.equal(cookieWithout('umami.session=keep', 'obs_analytics'), 'umami.session=keep')
assert.equal(cookieWithout('', 'obs_analytics'), '')

console.log('analytics gate checks passed')
