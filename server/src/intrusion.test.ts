import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { startDecoys } from '../../electron/decoy.js'
import {
  acceptDecoyConnections,
  assembleListening,
  commonDecoyOffers,
  announceOnce,
  decoyName,
  decoyProfile,
  decoySeed,
  listeningNames,
  probeWatchAction,
  intrusionAlertText,
  judgeIntrusion,
  pickDecoys,
  profilesFromLog,
  responsibleAddress,
  sameSubnet,
  scanProfiles,
} from '../../shared/intrusion.js'
import { anchorRules, chooseBlocks, rulesAreSafe } from '../../shared/hostBlock.js'
import { authBucket, loginDecision } from './rateLimit.js'
import { asStoredSite, type SiteEvent } from '../../shared/sites.js'
import type { SubnetHost } from '../../shared/ownedNetwork.js'

const NOW = '2026-12-05T15:00:00.000Z'
const DAY = '2026-12-05'

function host(ip: string, name: string | null, mac: string | null): SubnetHost {
  return { ip, role: 'host', present: true, mac, name, services: [], ports: [] }
}

const kitchen = host('10.1.1.5', 'kitchen', 'aa:bb:cc:dd:ee:10')
const spare = host('10.1.1.8', 'spare', 'aa:bb:cc:dd:ee:11')

function touch(ip: string, profileId: string, port: number, outcome: 'hit' | 'attempted' = 'hit') {
  return { at: NOW, ip, profileId, port, outcome }
}

const picked = pickDecoys('site-a', DAY, [])
assert.equal(picked[0]?.profileId, 'xbox')
assert.equal(picked[1]?.profileId, 'tapo')
assert.equal(picked.some((item) => item.profileId === 'ftp' || item.profileId === 'ssh'), false)
assert.equal(picked.find((item) => item.profileId === 'tapo')?.ports.some((item) => item.port === 554), false)
assert.equal(decoyProfile('tapo')?.ports.some((item) => item.port === 554), true)
assert.equal(decoyProfile('ftp')?.selectable, false)
assert.equal(decoyProfile('ssh')?.selectable, false)
assert.match(decoyProfile('ssh')?.banner ?? '', /OpenSSH/)
assert.ok(picked.every((item) => item.ports.every((socket) => socket.port >= 1024)))

let changed = false
const firstExtras = picked.map((item) => item.profileId).filter((id) => id !== 'xbox' && id !== 'tapo').join()
for (let n = 0; n < 40 && !changed; n += 1) {
  const other = pickDecoys('site-a', `day-${n}`, [])
  const extras = other.map((item) => item.profileId).filter((id) => id !== 'xbox' && id !== 'tapo').join()
  if (extras !== firstExtras) changed = true
}
assert.equal(changed, true)

assert.notEqual(decoyName('xbox', decoySeed('site-a', DAY), ['XboxOne', 'Xbox-Series-X']), 'XboxOne')
assert.equal(pickDecoys('site-a', DAY, ['XboxOne', 'Xbox-Series-X', 'XboxSeriesX']).some((item) => item.profileId === 'xbox'), false)

let sharedPort = false
for (let n = 0; n < 80 && !sharedPort; n += 1) {
  const rows = pickDecoys('site-a', `pair-${n}`, [])
  const canary = rows.find((item) => item.profileId === 'canary')
  if (canary && rows.some((item) => item.profileId === 'windows')) {
    assert.equal(canary.ports.some((item) => item.port === 3389), false)
    sharedPort = true
  }
}
assert.equal(sharedPort, true)
assert.equal(sameSubnet('10.1.1.5', '10.1.1.1', 24), true)
assert.equal(sameSubnet('10.1.2.5', '10.1.1.1', 24), false)
assert.equal(sameSubnet('8.8.8.8', '10.1.1.1', 24), false)

const missing = ['printer', 'roku', 'diskstation', 'ps5', 'chromecast', 'ipcam', 'windows', 'kasa', 'canary']
  .find((id) => !picked.some((item) => item.profileId === id))
assert.ok(missing)
const added = assembleListening('site-a', DAY, [], [missing])
assert.equal(added.filter((item) => item.profileId === missing).length, 1)
const twice = assembleListening('site-a', DAY, [], [picked[0]?.profileId ?? 'xbox'])
assert.equal(twice.filter((item) => item.profileId === picked[0]?.profileId).length, 1)

const roku = { bssid: '08:05:81:00:00:01', ssid: 'Living Room', vendorOuis: [] }
assert.equal(commonDecoyOffers([roku]).length, 0)
assert.equal(commonDecoyOffers([roku, { ...roku, bssid: '08:05:81:00:00:02' }])[0]?.profileId, 'roku')
assert.equal(commonDecoyOffers([
  { bssid: '00:15:6d:00:00:01', ssid: 'office', vendorOuis: [] },
  { bssid: '00:15:6d:00:00:02', ssid: 'office', vendorOuis: [] },
]).length, 0)
assert.equal(commonDecoyOffers([
  { bssid: '00:03:93:00:00:01', ssid: 'mac', vendorOuis: [] },
  { bssid: '00:03:93:00:00:02', ssid: 'mac', vendorOuis: [] },
]).length, 0)
assert.equal(commonDecoyOffers([
  { bssid: 'b8:27:eb:00:00:01', ssid: 'pi', vendorOuis: [] },
  { bssid: 'b8:27:eb:00:00:02', ssid: 'pi', vendorOuis: [] },
]).length, 0)
const canon = commonDecoyOffers([
  { bssid: '00:1e:8f:10:00:01', ssid: 'pixma-office', vendorOuis: [] },
  { bssid: '00:1e:8f:10:00:02', ssid: 'pixma-office', vendorOuis: [] },
])
assert.equal(canon[0]?.profileId, 'printer-canon')
assert.deepEqual(announceOnce([
  { name: 'XboxSeriesX', port: 3074, transport: 'tcp' },
  { name: 'XboxSeriesX', port: 3074, transport: 'udp' },
  { name: 'XboxSeriesX', port: 5050, transport: 'udp' },
  { name: 'DiskStation', port: 5000, transport: 'tcp' },
  { name: 'DiskStation', port: 5001, transport: 'tcp' },
]), [
  { name: 'XboxSeriesX', port: 3074 },
  { name: 'DiskStation', port: 5000 },
])
assert.deepEqual(announceOnce([
  { name: 'Xbox-Series-X', port: 5050, transport: 'udp' },
  { name: 'XboxSeriesX', port: 3074, transport: 'tcp' },
]), [{ name: 'XboxSeriesX', port: 3074 }])
assert.deepEqual(listeningNames([
  { name: 'XboxSeriesX', port: 3074, transport: 'tcp' },
  { name: 'XboxSeriesX', port: 3074, transport: 'udp' },
  { name: 'XboxSeriesX', port: 5050, transport: 'udp' },
  { name: 'DiskStation', port: 5000, transport: 'tcp' },
  { name: 'DiskStation', port: 5001, transport: 'tcp' },
]), ['XboxSeriesX', 'DiskStation'])
const home = [{ ssid: 'Home', bssid: 'aa:bb:cc:dd:ee:ff' }]
assert.equal(probeWatchAction({ joined: null, claims: home, boundAddress: '10.0.0.8', interfaceAddress: '10.0.0.8' }), 'keep')
assert.equal(probeWatchAction({ joined: { ssid: '', bssid: '' }, claims: home, boundAddress: null, interfaceAddress: '10.0.0.8' }), 'keep')
assert.equal(probeWatchAction({ joined: { ssid: 'Cafe', bssid: '11:22:33:44:55:66' }, claims: home, boundAddress: '10.0.0.8', interfaceAddress: '10.0.0.8' }), 'stop')
assert.equal(probeWatchAction({ joined: null, claims: home, boundAddress: '10.0.0.8', interfaceAddress: '10.0.1.8' }), 'stop')
assert.equal(probeWatchAction({ joined: { ssid: 'Home', bssid: 'aa:bb:cc:dd:ee:ff' }, claims: home, boundAddress: '10.0.0.8', interfaceAddress: '10.0.1.8' }), 'run')
assert.equal(probeWatchAction({ joined: { ssid: 'Home', bssid: 'aa:bb:cc:dd:ee:ff' }, claims: home, boundAddress: null, interfaceAddress: '10.0.0.8' }), 'run')
assert.equal(decoyName('printer-canon', 1, []), 'Canon')
assert.equal((decoyName('printer-canon', 1, []) ?? '').includes('pixma'), false)

const known = judgeIntrusion({
  touches: [touch('10.1.1.5', 'xbox', 3074)],
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [],
  priorEvents: [],
  now: NOW,
})
assert.equal(known.event?.severity, 'review')
assert.match(known.event?.detail ?? '', /kitchen/)
assert.equal(known.event?.bssid, 'aa:bb:cc:dd:ee:10')

const fresh = judgeIntrusion({
  touches: [touch('10.1.1.8', 'xbox', 3074)],
  hosts: [spare],
  previousHosts: [kitchen],
  radioEvents: [],
  priorEvents: [],
  now: NOW,
})
assert.equal(fresh.event?.severity, 'critical')

const many = judgeIntrusion({
  touches: [touch('10.1.1.5', 'xbox', 3074), touch('10.1.1.5', 'tapo', 2020)],
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [],
  priorEvents: [],
  now: NOW,
})
assert.equal(many.event?.severity, 'critical')

const twin: SiteEvent = {
  kind: 'evil_twin',
  severity: 'critical',
  at: NOW,
  bssid: '10:20:30:40:50:60',
  ssid: 'House',
  channel: 6,
  detail: 'A second radio is using the claimed name.',
  episode: 'walk-1',
}
const radio = judgeIntrusion({
  touches: [touch('10.1.1.5', 'xbox', 3074)],
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [twin],
  priorEvents: [],
  now: NOW,
})
assert.equal(radio.event?.severity, 'critical')
assert.equal(radio.event?.bssid, '10:20:30:40:50:60')
assert.match(radio.event?.detail ?? '', /kitchen/)
assert.match(radio.event?.detail ?? '', /did not join the radio/)

const jammed = judgeIntrusion({
  touches: [touch('10.1.1.5', 'xbox', 3074)],
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [{ ...twin, kind: 'jam', severity: 'review', bssid: '10:20:30:40:50:61' }],
  priorEvents: [],
  now: NOW,
})
assert.equal(jammed.event?.severity, 'review')
assert.equal(jammed.event?.bssid, 'aa:bb:cc:dd:ee:10')

const several = judgeIntrusion({
  touches: [touch('10.1.1.5', 'xbox', 3074), touch('10.1.1.5', 'xbox', 3074), touch('10.1.1.8', 'tapo', 2020)],
  hosts: [kitchen, spare],
  previousHosts: [kitchen, spare],
  radioEvents: [],
  priorEvents: [],
  now: NOW,
})
assert.match(several.event?.detail ?? '', /10\.1\.1\.8/)
assert.match(several.event?.detail ?? '', /kitchen/)

const again = judgeIntrusion({
  touches: [touch('10.1.1.5', 'xbox', 3074)],
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [],
  priorEvents: known.event ? [known.event] : [],
  now: NOW,
})
assert.equal(again.event, null)
assert.equal(again.repeat, true)

const outside = judgeIntrusion({
  touches: [touch('8.8.8.8', 'xbox', 3074)],
  hosts: [],
  previousHosts: [],
  radioEvents: [],
  priorEvents: [],
  now: NOW,
})
assert.equal(outside.event, null)

const logged = acceptDecoyConnections([
  { at: NOW, ip: '10.1.1.5', profileId: 'xbox', port: 3074, outcome: 'hit', decoyName: 'XboxOne' },
  { at: NOW, ip: '10.1.1.5', profileId: 'tapo', port: 2020, outcome: 'hit', decoyName: 'C210' },
  { at: NOW, ip: '10.1.1.9', profileId: 'xbox', port: 3074, outcome: 'attempted', decoyName: 'XboxOne' },
  { at: NOW, ip: '8.8.8.8', profileId: 'xbox', port: 3074, outcome: 'hit', decoyName: 'XboxOne' },
  { at: NOW, ip: '10.1.1.5', profileId: 'xbox', port: 3074, outcome: 'hit', decoyName: 'XboxOne', payload: 'secret' },
], [kitchen])
assert.equal(logged.some((row) => row.ip === '8.8.8.8'), false)
assert.equal(JSON.stringify(logged).includes('secret'), false)
assert.equal(logged.some((row) => row.outcome === 'attempted'), true)
assert.equal(logged.some((row) => row.ip === '10.1.1.5' && row.profiled), true)
const counted = acceptDecoyConnections([
  { at: NOW, ip: '10.1.1.5', profileId: 'xbox', port: 3074, outcome: 'hit', decoyName: 'XboxOne', bytes: 12, transport: 'tcp' },
  { at: NOW, ip: '10.1.1.5', profileId: 'xbox', port: 3074, outcome: 'hit', decoyName: 'XboxOne', bytes: 'secret' },
], [kitchen])
assert.equal(counted.length, 1)
assert.equal(counted[0]?.bytes, 12)
assert.equal(counted[0]?.transport, 'tcp')
assert.equal(JSON.stringify(counted).includes('secret'), false)
assert.equal(responsibleAddress(logged)?.name, 'kitchen')
const mail = intrusionAlertText('Home', known.event?.detail ?? '', logged)
assert.match(mail, /kitchen/)
assert.match(mail, /10\.1\.1\.5/)
assert.match(mail, /attempted/)
assert.match(mail, /hit/)
assert.match(mail, /profiled/)

const stored = asStoredSite('site-1', {
  name: 'Home',
  boundary: { kind: 'radius', lat: 47.6, lon: -122.3, radiusM: 150 },
  claims: [],
  extraDecoys: ['ftp', 'xbox', 'tapo', 'roku', 'printer', 'ps5'],
  events: [
    { kind: 'intrusion', severity: 'review', at: NOW, bssid: '10.1.1.5', ssid: 'Xbox', channel: null, detail: 'Likely source', episode: '2026-12-05|10.1.1.5|xbox|' },
    { kind: 'intrusion', severity: 'review', at: NOW, bssid: '8.8.8.8', ssid: 'Xbox', channel: null, detail: 'Likely source', episode: '2026-12-05|8.8.8.8|xbox|' },
  ],
})
assert.deepEqual(stored?.extraDecoys, ['xbox', 'tapo', 'roku', 'printer'])
assert.equal(stored?.events.length, 1)
assert.equal(stored?.events[0]?.bssid, '10.1.1.5')

const dark = await startDecoys({
  address: '127.0.0.1',
  prefix: 32,
  decoys: [{ profileId: 'ftp', name: 'WDMyCloud' }, { profileId: 'ssh', name: 'raspberrypi' }],
  testLocal: true,
})
assert.equal(dark.bound.length, 0)
assert.ok(dark.bound.every((item) => item.port >= 1024))
await dark.stop()

const session = await startDecoys({
  address: '127.0.0.1',
  prefix: 32,
  decoys: [{ profileId: 'xbox', name: 'XboxOne' }],
  testLocal: true,
  portOverride: 0,
})
try {
  const port = session.bound[0]?.port ?? 0
  assert.ok(port >= 1024)
  await new Promise<void>((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port }, () => {
      socket.end('SECRET-PAYLOAD')
    })
    socket.on('data', () => reject(new Error('the decoy wrote a banner')))
    socket.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNRESET') resolve()
      else reject(error)
    })
    socket.on('close', () => resolve())
  })
  await new Promise((resolve) => setTimeout(resolve, 30))
  const heard = session.drain()
  assert.equal(heard.length, 1)
  assert.equal(typeof heard[0]?.bytes, 'number')
  assert.equal(JSON.stringify(heard).includes('SECRET'), false)
  assert.equal('payload' in (heard[0] ?? {}), false)
} finally {
  await session.stop()
}

const sweepAt = (port: number, seconds: number) => ({
  at: new Date(Date.parse(NOW) + seconds * 1000).toISOString(),
  ip: '10.1.1.5',
  profileId: 'canary',
  port,
  outcome: 'hit' as const,
  decoyName: 'Canary',
  transport: 'tcp' as const,
  bytes: port === 2222 ? 20 : 0,
})
const sweepTouches = [sweepAt(2222, 0), sweepAt(3389, 1), sweepAt(5900, 2), sweepAt(9200, 3)]
const sweep = judgeIntrusion({
  touches: sweepTouches,
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [],
  priorEvents: known.event ? [known.event] : [],
  now: sweepTouches[3]?.at ?? NOW,
})
assert.equal(sweep.event?.severity, 'critical')
assert.match(sweep.event?.detail ?? '', /port sweep/)
assert.match(sweep.event?.detail ?? '', /kitchen/)
assert.match(sweep.event?.episode ?? '', /\|sweep\|/)
assert.equal(sweep.profiles[0]?.ports.join(','), '2222,3389,5900,9200')
assert.equal(sweep.profiles[0]?.bytes, 20)
assert.match(sweep.profiles[0]?.summary ?? '', /20 bytes arrived/)
assert.equal(sweep.profiles.some((profile) => /nmap|masscan/i.test(profile.summary)), false)

const bruteTouches = Array.from({ length: 8 }, (_, index) => ({
  at: new Date(Date.parse(NOW) + index * 1000).toISOString(),
  ip: '10.1.1.5',
  profileId: 'xbox',
  port: 3074,
  outcome: index < 6 ? 'hit' as const : 'attempted' as const,
  decoyName: 'XboxOne',
}))
const brute = judgeIntrusion({
  touches: bruteTouches,
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [],
  priorEvents: [],
  now: bruteTouches[7]?.at ?? NOW,
})
assert.equal(brute.event?.severity, 'critical')
assert.match(brute.event?.detail ?? '', /repeated connections to one port/)
assert.match(brute.event?.episode ?? '', /\|brute\|/)
assert.equal(brute.events.length, 1)

const both = judgeIntrusion({
  touches: [
    ...sweepTouches,
    ...Array.from({ length: 8 }, (_, index) => sweepAt(2222, index)),
  ],
  hosts: [kitchen],
  previousHosts: [kitchen],
  radioEvents: [],
  priorEvents: [],
  now: new Date(Date.parse(NOW) + 7000).toISOString(),
})
assert.equal(both.events.map((event) => event.episode.includes('|sweep|') ? 'sweep' : 'brute').join(','), 'sweep,brute')

const stale = scanProfiles(sweepTouches, new Date(Date.parse(NOW) + 120_000).toISOString())
assert.equal(stale.length, 0)
const kept = profilesFromLog(sweepTouches)
assert.equal(kept[0]?.pattern, 'sweep')

const slow = scanProfiles([
  sweepAt(2222, 0),
  { ...sweepAt(3389, 0), at: new Date(Date.parse(NOW) + 61_000).toISOString() },
], new Date(Date.parse(NOW) + 61_000).toISOString())
assert.equal(slow.length, 0)

const rules = anchorRules({
  blocks: [{ ip: '10.1.1.5' }, { ip: '10.1.1.9' }],
  self: '10.1.1.8',
  gateway: '10.1.1.1',
  exclusions: [],
  decoyPorts: [3074, 2020, 21, 70000],
})
assert.equal(rulesAreSafe(rules), true)
assert.match(rules, /^pass in quick inet proto \{ tcp, udp \} from 10\.1\.1\.5 to 10\.1\.1\.8 port \{ 2020, 3074 \}/)
assert.match(rules, /pass in quick inet proto \{ tcp, udp \} from 10\.1\.1\.9 to 10\.1\.1\.8 port \{ 2020, 3074 \}/)
assert.match(rules, /block drop in quick inet from 10\.1\.1\.5 to 10\.1\.1\.8/)
assert.ok(rules.indexOf('pass') < rules.indexOf('block'))
assert.equal(rules.includes('21'), false)
assert.equal(anchorRules({
  blocks: [{ ip: '10.1.1.1' }],
  self: '10.1.1.8',
  gateway: '10.1.1.1',
  exclusions: [],
  decoyPorts: [3074],
}), '')
assert.equal(anchorRules({
  blocks: [{ ip: '8.8.8.8' }],
  self: '10.1.1.8',
  gateway: '10.1.1.1',
  exclusions: [],
  decoyPorts: [3074],
}), '')
assert.equal(anchorRules({
  blocks: [{ ip: '10.1.1.5' }],
  self: '10.1.1.8',
  gateway: '10.1.1.1',
  exclusions: ['10.1.1.5'],
  decoyPorts: [3074],
}), '')
assert.equal(anchorRules({
  blocks: [{ ip: '10.1.1.8' }],
  self: '10.1.1.8',
  gateway: null,
  exclusions: [],
  decoyPorts: [3074],
}), '')
assert.equal(anchorRules({
  blocks: [{ ip: '10.1.1.5\nblock drop in quick all' }],
  self: '10.1.1.8',
  gateway: null,
  exclusions: [],
  decoyPorts: [3074],
}), '')
assert.equal(chooseBlocks({
  profiles: sweep.profiles,
  now: Date.parse(NOW),
  self: '10.1.1.8',
  gateway: '10.1.1.1',
  exclusions: [],
  blockSweeps: true,
  blockBrute: true,
  names: { '10.1.1.5': 'kitchen' },
})[0]?.name, 'kitchen')
assert.equal(chooseBlocks({
  profiles: brute.profiles,
  now: Date.parse(NOW),
  self: '10.1.1.8',
  gateway: '10.1.1.1',
  exclusions: [],
  blockSweeps: false,
  blockBrute: false,
}).length, 0)
assert.equal(loginDecision(10), 'issue')
assert.equal(loginDecision(11), 'silent')
assert.match(authBucket('request', '203.0.113.9', 1_700_000_000_000), /^auth:request:203\.0\.113\.9:\d+$/)
assert.match(authBucket('verify', 'unknown', 1_700_000_000_000), /^auth:verify:unknown:\d+$/)

console.log('intrusion checks passed')
