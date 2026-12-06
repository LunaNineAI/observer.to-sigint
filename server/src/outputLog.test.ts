import assert from 'node:assert/strict'
import {
  appendOutput,
  clearOutput,
  errorText,
  outputLines,
  resetOutputLog,
  scrubMessage,
  subscribeOutput,
} from '../../shared/outputLog.ts'

resetOutputLog()

assert.equal(scrubMessage('  hello   there '), 'hello there')
assert.equal(
  scrubMessage("Error invoking remote method 'wardrive:save': Error: The journal could not be written."),
  'The journal could not be written.',
)
assert.equal(scrubMessage('Choose a site before sensing.'), 'Choose a site before sensing.')

const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N'
assert.equal(scrubMessage(`session ${jwt} ended`), 'session [token] ended')
assert.equal(scrubMessage('Authorization bearer abcdefghijklmnop'), 'Authorization bearer [token]')
assert.equal(scrubMessage('open https://observer.to/auth/verify?token=abc123&next=1'), 'open https://observer.to/auth/verify?token=[token]&next=1')
assert.equal(scrubMessage('link q8sK2mN0pL4vR7wY1cH3dF6gJ9kT5nB8 ready'), 'link [token] ready')
assert.equal(scrubMessage(''), '')
assert.equal(scrubMessage('x'.repeat(400)).length, 300)
assert.equal(scrubMessage('x'.repeat(400)).endsWith('…'), true)

assert.equal(errorText(new Error('Sites could not be loaded'), 'fallback'), 'Sites could not be loaded')
assert.equal(errorText(new Error(`bad ${jwt}`), 'fallback'), 'bad [token]')
assert.equal(errorText(new Error('   '), 'The catalog is unavailable'), 'The catalog is unavailable')
assert.equal(errorText(null, 'The catalog is unavailable'), 'The catalog is unavailable')
assert.equal(errorText('plain failure', 'fallback'), 'plain failure')

assert.equal(appendOutput('output', '   '), null)
assert.equal(outputLines().length, 0)

const first = appendOutput('output', 'Drive stopped.')
assert.equal(first?.message, 'Drive stopped.')
assert.equal(appendOutput('output', 'Drive stopped.')?.id, first?.id)
assert.equal(outputLines().length, 1)
assert.ok(appendOutput('error', 'Drive stopped.'))
assert.equal(outputLines().length, 2)
assert.ok(appendOutput('output', 'Drive stopped.'))
assert.equal(outputLines().length, 3)

let notices = 0
const stop = subscribeOutput(() => {
  notices += 1
})
appendOutput('error', 'Sites could not be loaded')
assert.equal(notices, 1)
clearOutput()
assert.equal(outputLines().length, 0)
assert.equal(notices, 2)
clearOutput()
assert.equal(notices, 2)
stop()

resetOutputLog()
for (let index = 0; index < 201; index += 1) appendOutput('error', `failure ${index}`)
const kept = outputLines()
assert.equal(kept.length, 200)
assert.equal(kept[0]?.message, 'failure 1')
assert.equal(kept[199]?.message, 'failure 200')
resetOutputLog()
