import assert from 'node:assert/strict'
import { bindHost } from './bindHost.js'

assert.equal(bindHost({}), '127.0.0.1')
assert.equal(bindHost({ BIND_HOST: '127.0.0.1' }), '127.0.0.1')
assert.equal(bindHost({ BIND_HOST: 'localhost' }), 'localhost')
assert.equal(bindHost({ BIND_HOST: '::1' }), '::1')
assert.throws(() => bindHost({ BIND_HOST: '0.0.0.0' }), /localhost/)
assert.throws(() => bindHost({ RENDER: 'true', BIND_HOST: '127.0.0.1' }), /localhost/)

console.log('bind host checks passed')
