import type { HostScanReport } from '../shared/hostScan'
import type { SecurityReading } from '../shared/macSecurity'

let hostReport: HostScanReport | null = null
let readings: SecurityReading[] | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function rememberHostScan(report: HostScanReport) {
  hostReport = report
  emit()
}

export function lastHostScan(): HostScanReport | null {
  return hostReport
}

export function rememberSecurityReadings(next: SecurityReading[]) {
  readings = next
  emit()
}

export function lastSecurityReadings(): SecurityReading[] | null {
  return readings
}

export function subscribeSearchMemory(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
