import type { AirSweep } from './channel.js'
import type { OccupantAlert } from './occupancy.js'

export interface OccupancyFixture {
  nodes: { nodeId: number; rateHz: number; loss: boolean; rssi: number; calibrated: boolean; presence: boolean; moving: boolean; evidence: 'MEASURED' }[]
  channels: AirSweep['channels']
  tracks: { class: string; place: string; detail: string; channel: string }[]
  amplitudes: number[][]
  notice: string
}

export function occupancyFixture(): OccupancyFixture {
  const amplitudes = Array.from({ length: 32 }, (_, column) => (
    Array.from({ length: 48 }, (_, bin) => (bin === (column % 48) ? 40 : 6))
  ))
  return {
    nodes: [
      { nodeId: 1, rateHz: 20, loss: false, rssi: -48, calibrated: true, presence: true, moving: true, evidence: 'MEASURED' },
    ],
    channels: [
      {
        band: '5',
        channel: 149,
        frequencyMhz: 5745,
        widthMhz: 80,
        rssi: -62,
        noiseDbm: -92,
        utilization: 12,
        bssid: '60:60:1f:00:00:01',
        ssid: 'DRONE-1',
      },
    ],
    tracks: [
      { class: 'human', place: 'Server room', detail: 'a human-like mover in the Server room', channel: '' },
      { class: 'drone', place: 'Office', detail: 'a drone broadcast at this position', channel: '5 GHz channel 149, 80 MHz' },
    ],
    amplitudes,
    notice: 'a drone broadcast at this position',
  }
}

export function fixtureNotice(alert: Pick<OccupantAlert, 'detail'>): string {
  return alert.detail
}
