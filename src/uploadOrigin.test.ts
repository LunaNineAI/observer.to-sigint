import assert from 'node:assert/strict'
import { trustedUploadOrigin } from '../shared/apiOrigin'

const cloud = 'https://observer.to'
const local = 'https://127.0.0.1:9453'

assert.equal(trustedUploadOrigin('https://observer.to', cloud), cloud)
assert.equal(trustedUploadOrigin('https://observer.to/', cloud), cloud)
assert.equal(trustedUploadOrigin('https://OBSERVER.to', cloud), cloud)
assert.equal(trustedUploadOrigin('https://observer.to:443', cloud), cloud)
assert.equal(trustedUploadOrigin('https://127.0.0.1:9453', local), local)

assert.equal(trustedUploadOrigin('https://evil.example', cloud), null)
assert.equal(trustedUploadOrigin('https://observer.to.evil.example', cloud), null)
assert.equal(trustedUploadOrigin('https://evil.example/observer.to', cloud), null)
assert.equal(trustedUploadOrigin('http://observer.to', cloud), null)
assert.equal(trustedUploadOrigin('https://observer.to/api', cloud), null)
assert.equal(trustedUploadOrigin('https://observer.to/?a=1', cloud), null)
assert.equal(trustedUploadOrigin('https://observer.to/#a', cloud), null)
assert.equal(trustedUploadOrigin('https://user:pass@observer.to', cloud), null)
assert.equal(trustedUploadOrigin('javascript:alert(1)', cloud), null)
assert.equal(trustedUploadOrigin('', cloud), null)
assert.equal(trustedUploadOrigin(null, cloud), null)
assert.equal(trustedUploadOrigin(undefined, cloud), null)
assert.equal(trustedUploadOrigin(42, cloud), null)

assert.equal(trustedUploadOrigin('https://observer.to', local), null)
assert.equal(trustedUploadOrigin('https://127.0.0.1:9453', cloud), null)
assert.equal(trustedUploadOrigin('https://observer.to', 'not a url'), null)

console.log('upload origin checks passed')
