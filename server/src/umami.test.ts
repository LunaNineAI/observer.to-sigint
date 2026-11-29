import assert from 'node:assert/strict'
import { umamiBeforeSend } from '../../shared/umamiBeforeSend.js'
import { marketingConfigSource } from '../../site/lib/umami.js'

assert.equal(umamiBeforeSend('event', { hostname: 'observer.to', url: '/app' }, true), false)
assert.equal(umamiBeforeSend('event', null, false), false)

const local = umamiBeforeSend('event', {
  hostname: '127.0.0.1',
  url: '/auth/verify?token=secret#kept',
}, false)
assert.notEqual(local, false)
if (local !== false) {
  assert.equal(local.hostname, 'observer.to')
  assert.equal(local.url, '/auth/verify')
  assert.equal(JSON.stringify(local).includes('secret'), false)
}

const named = umamiBeforeSend('event', { hostname: 'localhost', url: '/app?invite=abc' }, false)
assert.notEqual(named, false)
if (named !== false) assert.equal(named.url, '/app')

const failure = umamiBeforeSend('error', {
  hostname: 'observer.to',
  url: '/app',
  stack: 'Error at /app?token=secret',
  nested: { frame: 'https://observer.to/auth/verify?token=secret' },
}, false)
assert.notEqual(failure, false)
if (failure !== false) {
  assert.equal(failure.stack, 'Error at /app')
  assert.equal((failure.nested as { frame: string }).frame, 'https://observer.to/auth/verify')
  assert.equal(JSON.stringify(failure).includes('token='), false)
}

const window = { umamiConfig: null as null | { websiteId: string; beforeSend: (type: string, payload: { hostname?: string; url?: string }) => { hostname?: string; url?: string } | false } }
new Function('window', marketingConfigSource('https://analytics.observer.to', 'site-id'))(window)
assert.equal(window.umamiConfig?.websiteId, 'site-id')
const sent = window.umamiConfig?.beforeSend('event', { hostname: 'localhost', url: '/auth/verify?token=secret' })
assert.notEqual(sent, false)
if (sent) {
  assert.equal(sent.hostname, 'observer.to')
  assert.equal(sent.url, '/auth/verify')
}

console.log('umami checks passed')
