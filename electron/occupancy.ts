import { createSocket, type Socket } from 'node:dgram'
import { amplitudesOf, parseCsiFrame, PresenceDetector, type LiveNodeFrame, type MotionBaseline } from '../shared/csi.js'

export class CsiListener {
  private socket: Socket | null = null
  private allow = new Set<string>()
  private readonly detectors = new Map<number, PresenceDetector>()
  private readonly arrivals = new Map<number, number[]>()

  constructor(
    private readonly onFrame: (frame: LiveNodeFrame) => void,
    private readonly onBaseline?: (nodeId: number, baseline: MotionBaseline) => void,
  ) {}

  listening(): boolean {
    return this.socket != null
  }

  start(allow: string[], baselines: Record<string, MotionBaseline> = {}): Promise<void> {
    this.stop()
    this.allow = new Set(validAllow(allow))
    for (const [nodeId, baseline] of Object.entries(baselines)) {
      const detector = new PresenceDetector()
      detector.restore(baseline)
      this.detectors.set(Number(nodeId), detector)
    }
    const socket = createSocket('udp4')
    this.socket = socket
    socket.on('message', (message, remote) => this.onMessage(message, remote.address))
    return new Promise((resolve, reject) => {
      const fail = (error: Error) => {
        this.stop()
        reject(error)
      }
      socket.once('error', fail)
      socket.bind(5005, () => {
        socket.off('error', fail)
        socket.on('error', () => undefined)
        resolve()
      })
    })
  }

  stop(): void {
    const socket = this.socket
    this.socket = null
    if (!socket) return
    socket.removeAllListeners()
    try {
      socket.close()
    } catch {
      /* closed */
    }
  }

  setAllow(allow: string[]): void {
    this.allow = new Set(validAllow(allow))
  }

  calibrate(nodeId: number): void {
    this.detector(nodeId).startCalibration()
  }

  private onMessage(message: Buffer, address: string): void {
    if (!this.allow.has(normalizeIp(address))) return
    if (message.length > 8192) return
    const bytes = new Uint8Array(message.length)
    bytes.set(message)
    const frame = parseCsiFrame(bytes)
    if (!frame) return
    const detector = this.detector(frame.nodeId)
    const before = detector.exportBaseline()
    const reading = detector.push(frame)
    const after = detector.exportBaseline()
    if (after && (!before || before.mean !== after.mean || before.sigma !== after.sigma)) this.onBaseline?.(frame.nodeId, after)
    const now = Date.now()
    const stamps = this.arrivals.get(frame.nodeId) ?? []
    stamps.push(now)
    while (stamps.length > 0 && now - (stamps[0] ?? now) > 2000) stamps.shift()
    this.arrivals.set(frame.nodeId, stamps)
    this.onFrame({
      nodeId: frame.nodeId,
      rssi: frame.rssi,
      sequence: frame.sequence,
      score: reading.score,
      presence: reading.presence,
      moving: reading.moving,
      calibrated: reading.calibrated,
      interference: reading.interference,
      loss: reading.loss,
      rateHz: Math.round((stamps.length / 2) * 10) / 10,
      amplitudes: amplitudesOf(frame.samples),
    })
  }

  private detector(nodeId: number): PresenceDetector {
    const existing = this.detectors.get(nodeId)
    if (existing) return existing
    const created = new PresenceDetector()
    this.detectors.set(nodeId, created)
    return created
  }
}

export function validAllow(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const out: string[] = []
  for (const item of values) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!isIp(trimmed) || out.includes(trimmed)) continue
    out.push(trimmed)
    if (out.length === 16) break
  }
  return out
}

function normalizeIp(address: string): string {
  const trimmed = address.trim().toLowerCase()
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed
}

function isIp(value: string): boolean {
  const parts = value.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}
