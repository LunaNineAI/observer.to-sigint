import assert from 'node:assert/strict'
import { pingArgs } from './ownedLan.js'
import {
  chooseWifiIface,
  collectSweep,
  commandAllowed,
  createLinuxScanner,
  fixFromTpv,
  nmcliSignalToRssi,
  parseBluezObjects,
  parseIwScan,
  parseNmcliActive,
  parseNmcliWifi,
  splitNmcli,
  wifiScanArgs,
  type GpsPort,
  type RadioBin,
  type RadioRun,
} from './linuxRadio.js'

assert.deepEqual(splitNmcli(String.raw`*:Office:AA\:BB\:CC\:DD\:EE\:01:80`), ['*', 'Office', 'AA:BB:CC:DD:EE:01', '80'])
assert.equal(nmcliSignalToRssi(100), -50)
assert.equal(nmcliSignalToRssi(80), -60)
assert.equal(nmcliSignalToRssi(0), -100)

assert.equal(chooseWifiIface('wlan0:wifi:connected\neth0:ethernet:connected\np2p0:wifi-p2p:disconnected\n'), 'wlan0')
assert.equal(chooseWifiIface('wlan1:wifi:disconnected\nwlan0:wifi:connected\n'), 'wlan0')
assert.equal(chooseWifiIface('bad name:wifi:connected\n'), null)

const nmcli = parseNmcliWifi([
  String.raw`*:Office:AA\:BB\:CC\:DD\:EE\:01:80:2437 MHz:6:WPA2:wlan0`,
  String.raw` :Cafe:AA\:BB\:CC\:DD\:EE\:02:40:5180 MHz:36:WPA2 WPA3:wlan0`,
  String.raw` :Open:AA\:BB\:CC\:DD\:EE\:03:20:2412 MHz:1:--:wlan0`,
].join('\n'))
assert.equal(nmcli.networks.length, 3)
assert.equal(nmcli.networks[0]?.ssid, 'Office')
assert.equal(nmcli.networks[0]?.bssid, 'aa:bb:cc:dd:ee:01')
assert.equal(nmcli.networks[0]?.rssi, -60)
assert.equal(nmcli.networks[0]?.channel, 6)
assert.equal(nmcli.networks[0]?.band, '2.4')
assert.deepEqual(nmcli.networks[0]?.securityTypes, ['PSK'])
assert.equal(nmcli.networks[0]?.capabilities, 'WPA2')
assert.deepEqual(nmcli.networks[1]?.securityTypes, ['SAE', 'PSK'])
assert.equal(nmcli.networks[1]?.capabilities, 'WPA3 SAE WPA2')
assert.deepEqual(nmcli.networks[2]?.securityTypes, ['OPEN'])
assert.deepEqual(nmcli.joined, { ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01' })
assert.deepEqual(parseNmcliActive('yes:Office:AA\\:BB\\:CC\\:DD\\:EE\\:01\nno:Cafe:AA\\:BB\\:CC\\:DD\\:EE\\:02\n'), {
  ssid: 'Office',
  bssid: 'aa:bb:cc:dd:ee:01',
})

const iwText = [
  'BSS aa:bb:cc:dd:ee:01(on wlan0) -- associated',
  '\tfreq: 2437',
  '\tsignal: -42.00 dBm',
  '\tnoise: -90 dBm',
  '\tSSID: Office',
  '\tcapability: ESS Privacy (0x0011)',
  '\tSupported rates: 6.0 54.0',
  '\tDS Parameter set: channel 6',
  '\tCountry: US\tEnvironment: Indoor/Outdoor',
  '\tRSN:\t * Version: 1',
  '\t\t * Authentication suites: PSK',
  '\tBSS Load:',
  '\t\t * station count: 3',
  '\t\t * channel utilisation: 25/255',
  '\t\t * available admission capacity: 20 [*32us]',
  '\tHT operation:',
  '\t\t * primary channel: 6',
  '\t\t * STA channel width: 20 MHz',
  '\tVendor specific: OUI 00:50:f2, data: 01 01',
  '\tVendor specific: OUI fa:0b:bc, data: 0d 01 02',
  'BSS aa:bb:cc:dd:ee:02(on wlan0)',
  '\tfreq: 5180',
  '\tsignal: -70.00 dBm',
  '\tSSID: Hall',
  '\tcapability: ESS (0x0001)',
  '\tVHT operation:',
  '\t\t * channel width: 1 (80 MHz)',
  '\t\t * center freq segment 1: 42',
  '\t\t * center freq segment 2: 0',
].join('\n')
const iw = parseIwScan(iwText)
assert.equal(iw.networks.length, 2)
assert.equal(iw.networks[0]?.rssi, -42)
assert.equal(iw.networks[0]?.countryCode, 'US')
assert.equal(iw.networks[0]?.stationCount, 3)
assert.equal(iw.networks[0]?.channelUtilization, 25)
assert.equal(iw.networks[0]?.maxRateMbps, 54)
assert.equal(iw.networks[0]?.wifiStandard, 'n')
assert.deepEqual(iw.networks[0]?.vendorOuis, ['00:50:f2', 'fa:0b:bc'])
assert.deepEqual(iw.networks[0]?.securityTypes, ['PSK'])
assert.equal(iw.interfaceBand, '2.4')
assert.equal(iw.interfaceChannel, 6)
assert.equal(iw.interfaceNoise, -90)
assert.deepEqual(iw.joined, { ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01' })
assert.equal(iw.remoteHits.length, 1)
assert.deepEqual(iw.remoteHits[0]?.bytes.slice(0, 6), [221, 6, 0xfa, 0x0b, 0xbc, 0x0d])
assert.equal(iw.networks[1]?.band, '5')
assert.equal(iw.networks[1]?.channelWidthMhz, 80)
assert.equal(iw.networks[1]?.centerFreq0, 5210)
assert.deepEqual(iw.networks[1]?.securityTypes, ['OPEN'])

const blue = parseBluezObjects(JSON.stringify({
  type: 'a{oa{sa{sv}}}',
  data: [
    [
      '/org/bluez/hci0',
      [['org.bluez.Adapter1', [['Powered', { type: 'b', data: true }]]]],
    ],
    [
      '/org/bluez/hci0/dev_AA_BB_CC_DD_EE_10',
      [[
        'org.bluez.Device1',
        [
          ['Address', { type: 's', data: 'AA:BB:CC:DD:EE:10' }],
          ['AddressType', { type: 's', data: 'public' }],
          ['Name', { type: 's', data: 'Lock' }],
          ['RSSI', { type: 'n', data: -61 }],
          ['TxPower', { type: 'n', data: 4 }],
          ['UUIDs', { type: 'as', data: ['0000fe9f-0000-1000-8000-00805f9b34fb'] }],
          ['ServiceData', {
            type: 'a{sv}',
            data: [
              ['0000180f-0000-1000-8000-00805f9b34fb', { type: 'ay', data: [1, 2, 3] }],
              ['0000fffa-0000-1000-8000-00805f9b34fb', { type: 'ay', data: Array.from({ length: 25 }, (_, index) => index) }],
            ],
          }],
        ],
      ]],
    ],
    [
      '/org/bluez/hci0/dev_BB_BB_CC_DD_EE_11',
      [[
        'org.bluez.Device1',
        [
          ['Address', { type: 's', data: 'BB:BB:CC:DD:EE:11' }],
          ['AddressType', { type: 's', data: 'random' }],
          ['RSSI', { type: 'n', data: -80 }],
        ],
      ]],
    ],
    [
      '/org/bluez/hci0/dev_CC_BB_CC_DD_EE_12',
      [[
        'org.bluez.Device1',
        [
          ['Address', { type: 's', data: 'CC:BB:CC:DD:EE:12' }],
          ['Name', { type: 's', data: 'Stale' }],
        ],
      ]],
    ],
  ],
}))
assert.equal(blue.adapterPath, '/org/bluez/hci0')
assert.equal(blue.devices.length, 2)
assert.equal(blue.devices[0]?.name, 'Lock')
assert.equal(blue.devices[0]?.addressType, 'public')
assert.equal(blue.devices[0]?.txPower, 4)
assert.deepEqual(blue.devices[0]?.serviceUuids, ['0000fe9f-0000-1000-8000-00805f9b34fb'])
assert.equal(blue.devices[1]?.addressType, 'random')
assert.equal(blue.devices[1]?.name, null)
assert.equal(blue.bleRemote.length, 1)
assert.equal(blue.bleRemote[0]?.length, 25)

const now = Date.parse('2026-12-06T22:00:05.000Z')
const fresh = fixFromTpv(JSON.stringify({
  class: 'TPV',
  mode: 3,
  time: '2026-12-06T22:00:04.000Z',
  lat: 47.6,
  lon: -122.3,
  alt: 12,
  epv: 4,
  eph: 8,
  speed: 1.5,
}), now, null)
assert.equal(fresh.fresh, true)
assert.equal(fresh.fix?.lat, 47.6)
assert.equal(fresh.fix?.accuracy, 8)
assert.equal(fresh.fix?.locationAgeMs, 1000)
assert.equal(fresh.fix?.relativeM, 0)
assert.equal(fresh.referenceAltitude, 12)
const stale = fixFromTpv(JSON.stringify({
  class: 'TPV',
  time: '2026-12-06T21:59:59.000Z',
  lat: 47.6,
  lon: -122.3,
  eph: 8,
}), now, 12)
assert.equal(stale.fresh, false)
assert.equal(stale.fix, null)
const loose = fixFromTpv(JSON.stringify({
  class: 'TPV',
  time: '2026-12-06T22:00:04.500Z',
  lat: 47.6,
  lon: -122.3,
  epx: 40,
  epy: 60,
}), now, 12)
assert.equal(loose.fresh, false)
const flat = fixFromTpv(JSON.stringify({
  class: 'TPV',
  mode: 2,
  time: '2026-12-06T22:00:04.000Z',
  lat: 47.6,
  lon: -122.3,
  eph: 8,
}), now, null)
assert.equal(flat.fresh, false)
assert.equal(flat.sawTpv, true)
const unmoded = fixFromTpv(JSON.stringify({
  class: 'TPV',
  mode: 3,
  time: '2026-12-06T22:00:04.000Z',
  lat: 47.6,
  lon: -122.3,
  eph: 8,
}), now, null)
assert.equal(unmoded.fresh, true)

assert.equal(commandAllowed('iw', ['dev', 'wlan0', 'scan', 'passive']), true)
assert.equal(commandAllowed('iw', ['dev', 'wlan0', 'scan']), false)
assert.equal(commandAllowed('iw', ['dev', 'wlan0', 'set', 'type', 'monitor']), false)
assert.equal(commandAllowed('iw', ['dev', 'wlan0;id', 'scan', 'passive']), false)
assert.equal(wifiScanArgs('wlan0')?.join(' '), 'dev wlan0 scan passive')
assert.equal(wifiScanArgs('../etc'), null)
assert.equal(commandAllowed('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE', 'device', 'status']), true)
assert.equal(commandAllowed('nmcli', ['dev', 'wifi', 'connect', 'Office']), false)
assert.equal(commandAllowed('busctl', ['call', '--json=short', 'org.bluez', '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects']), true)
assert.equal(commandAllowed('busctl', ['call', 'org.bluez', '/org/bluez/hci0', 'org.bluez.Adapter1', 'StartDiscovery']), true)
assert.equal(commandAllowed('busctl', ['call', 'org.bluez', '/org/bluez/hci0/dev_AA', 'org.bluez.Device1', 'Connect']), false)
assert.equal(commandAllowed('busctl', ['call', 'org.bluez', '/org/bluez/hci0', 'org.bluez.Device1', 'Pair']), false)

assert.deepEqual(pingArgs('10.0.0.2', 'linux'), ['-n', '-c', '1', '-W', '1', '10.0.0.2'])
assert.deepEqual(pingArgs('10.0.0.2', 'darwin'), ['-n', '-c', '1', '-W', '300', '10.0.0.2'])

const calls: { bin: RadioBin; args: readonly string[] }[] = []
const gps: GpsPort = {
  start() {},
  stop() {},
  status: () => 'granted',
  fix: () => ({ lat: 47.6, lon: -122.3, accuracy: 5, locationAgeMs: 100, altitudeM: 12, verticalAccuracyM: 4, relativeM: 0, speedMps: 1 }),
  forget() {},
}
function run(bin: RadioBin, args: readonly string[]): Promise<RadioRun> {
  calls.push({ bin, args })
  assert.equal(commandAllowed(bin, args), true)
  if (bin === 'nmcli' && args[1] === '-f' && args[2] === 'DEVICE,TYPE,STATE') {
    return Promise.resolve({ ok: true, stdout: 'wlan0:wifi:connected\n' })
  }
  if (bin === 'iw') return Promise.resolve({ ok: true, stdout: iwText })
  if (bin === 'busctl' && args.includes('GetManagedObjects')) {
    return Promise.resolve({ ok: true, stdout: JSON.stringify({ data: blueRaw() }) })
  }
  return Promise.resolve({ ok: false, stdout: '' })
}

function blueRaw(): unknown[] {
  return [
    ['/org/bluez/hci0', [['org.bluez.Adapter1', []]]],
    ['/org/bluez/hci0/dev_AA_BB_CC_DD_EE_10', [[
      'org.bluez.Device1',
      [
        ['Address', { data: 'AA:BB:CC:DD:EE:10' }],
        ['AddressType', { data: 'public' }],
        ['Name', { data: 'Lock' }],
        ['RSSI', { data: -61 }],
      ],
    ]]],
  ]
}

const sweep = await collectSweep({ run, now: () => now, gps })
assert.equal(sweep.body.cellOn, false)
assert.equal(sweep.body.wifiOn, true)
assert.equal(sweep.body.bluetoothOn, true)
assert.equal(sweep.body.lat, 47.6)
assert.equal((sweep.body.networks as { bssid: string }[])[0]?.bssid, 'aa:bb:cc:dd:ee:01')
assert.equal((sweep.body.devices as { address: string }[])[0]?.address, 'aa:bb:cc:dd:ee:10')
assert.equal((sweep.body.remoteHits as unknown[]).length, 1)
assert.deepEqual(sweep.joined, { ssid: 'Office', bssid: 'aa:bb:cc:dd:ee:01' })
assert.equal(calls.some((call) => call.bin === 'iw' && call.args.includes('monitor')), false)
assert.equal(calls.some((call) => call.args.some((arg) => /connect|pair|pcap|tcpdump/i.test(arg))), false)

calls.length = 0
const coarseGps: GpsPort = { ...gps, status: () => 'not-determined', fix: () => null }
const coarse = await collectSweep({
  run(bin, args) {
    calls.push({ bin, args })
    assert.equal(commandAllowed(bin, args), true)
    if (bin === 'nmcli' && args[2] === 'DEVICE,TYPE,STATE') return Promise.resolve({ ok: true, stdout: 'wlan0:wifi:connected\n' })
    if (bin === 'iw') return Promise.resolve({ ok: false, stdout: '', stderr: 'Operation not permitted' })
    if (bin === 'nmcli' && args.includes('IN-USE,SSID,BSSID,SIGNAL,FREQ,CHAN,SECURITY,DEVICE')) {
      return Promise.resolve({ ok: true, stdout: String.raw`*:Office:AA\:BB\:CC\:DD\:EE\:01:80:2437 MHz:6:WPA2:wlan0` })
    }
    if (bin === 'busctl') return Promise.resolve({ ok: false, stdout: '' })
    return Promise.resolve({ ok: false, stdout: '' })
  },
  now: () => now,
  gps: coarseGps,
})
assert.equal(coarse.body.message, 'Scanning. Allow Location to record where networks were heard. Start gpsd.')
const approximate = await collectSweep({
  run(bin, args) {
    assert.equal(commandAllowed(bin, args), true)
    if (bin === 'nmcli' && args[2] === 'DEVICE,TYPE,STATE') return Promise.resolve({ ok: true, stdout: 'wlan0:wifi:connected\n' })
    if (bin === 'iw') return Promise.resolve({ ok: false, stdout: '' })
    if (bin === 'nmcli' && args.includes('IN-USE,SSID,BSSID,SIGNAL,FREQ,CHAN,SECURITY,DEVICE')) {
      return Promise.resolve({ ok: true, stdout: String.raw`*:Office:AA\:BB\:CC\:DD\:EE\:01:80:2437 MHz:6:WPA2:wlan0` })
    }
    if (bin === 'busctl' && args.includes('GetManagedObjects')) {
      return Promise.resolve({ ok: true, stdout: JSON.stringify({ data: [['/org/bluez/hci0', [['org.bluez.Adapter1', []]]]] }) })
    }
    return Promise.resolve({ ok: false, stdout: '' })
  },
  now: () => now,
  gps,
})
assert.equal(approximate.body.message, 'Scanning nearby networks. Signal is approximate until iw is allowed.')
assert.equal((coarse.body.networks as { rssi: number }[])[0]?.rssi, -60)
assert.equal(calls.filter((call) => call.bin === 'iw').every((call) => call.args[3] === 'passive'), true)

const payloads: string[] = []
const scanner = createLinuxScanner({
  run() {
    return Promise.resolve({ ok: false, stdout: '' })
  },
  now: () => now,
  openGps: () => gps,
})
scanner.start((json) => payloads.push(json))
const started = Date.now()
while (payloads.length === 0 && Date.now() - started < 1000) {
  await new Promise((resolve) => setTimeout(resolve, 10))
}
scanner.stop()
assert.equal(payloads.length >= 1, true)
assert.equal(JSON.parse(payloads[payloads.length - 1] ?? '{}').stopped, true)
assert.equal(scanner.locationStatus(), 'granted')

console.log('linux radio checks passed')
