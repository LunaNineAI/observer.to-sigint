import type { SiteReport } from './siteReport.js'
import { boundaryLabel, siteDiff } from './sites.js'
import { formatSpan, type UnitSystem } from './units.js'

export const CRITICAL_DAILY_CAP = 20

export interface AlertConfiguration {
  kinds: string[]
  destinations: string[]
  dailyCap: number
}

export interface RadioFingerprint {
  ssid: string
  bssid: string
  vendorOuis: string[]
  capabilities: string
  wifiStandard: string
  security: string
  channelWidthMhz: number | null
  stationCount: number | null
  areaLabel: string | null
}

export const DEFAULT_ALERT_KINDS = [
  'a claimed network heard as open or WEP',
  'a claimed name on a BSSID that was not claimed',
  'a claimed BSSID on a different channel',
  'a new SSID that is not on the claim list',
  'an open network that appears inside the boundary',
]

export function pciSections(
  report: SiteReport,
  alerts: AlertConfiguration = { kinds: DEFAULT_ALERT_KINDS, destinations: [], dailyCap: CRITICAL_DAILY_CAP },
  fingerprints: RadioFingerprint[] = [],
  system: UnitSystem = 'metric',
): string[] {
  const diff = siteDiff(report.site)
  const radios = report.site.radios ?? []
  const claimed = new Set(report.site.claims.flatMap((claim) => claim.bssid ? [claim.bssid] : []))
  const results = radios.map((radio) => {
    const name = radio.ssid.trim() || 'Hidden network'
    const onList = claimed.has(radio.bssid) ? 'on the claim list' : 'not on the claim list'
    const channel = radio.channel == null ? 'channel unknown' : `channel ${radio.channel}`
    const area = radio.area
      ? ` Approximate area from the walks: ${radio.area.lat.toFixed(5)}, ${radio.area.lon.toFixed(5)}, radius ${formatSpan(radio.area.radiusM, system)}. Transmit power is unknown.`
      : ''
    return `${name} ${radio.bssid}, ${channel}, ${radio.security}, first seen ${radio.firstSeen}, last seen ${radio.lastSeen}, ${onList}.${area}`
  })
  const fingerprintsText = fingerprints.map((radio) => {
    const name = radio.ssid.trim() || 'Hidden network'
    const oui = radio.vendorOuis.length ? radio.vendorOuis.join(', ') : 'none reported'
    const width = radio.channelWidthMhz == null ? 'width unknown' : `${radio.channelWidthMhz} MHz`
    const stations = radio.stationCount == null ? 'station count not reported' : `${radio.stationCount} stations`
    const area = radio.areaLabel ? ` ${radio.areaLabel}` : ''
    return `${name} ${radio.bssid}. OUI ${oui}. Capabilities ${radio.capabilities || 'not reported'}. Standard ${radio.wifiStandard || 'not reported'}. Security ${radio.security}. ${width}. ${stations}.${area}`
  })
  const destinations = alerts.destinations.length ? alerts.destinations.join(', ') : 'email on the workspace'
  return [
    `${report.site.name}`,
    'Observer.to PCI DSS 11.2.1 wireless scan. This pack is evidence for your own assessment of unauthorized wireless access points. It is not an attestation and it does not certify compliance.',
    'Methodology. Observer.to records public beacons while a sensor is inside the saved site boundary. The claim list is the authorized inventory. Detection is the difference between the radios heard on the walk and that list. The Mac radio records beacons it can hear. This pack does not describe monitor mode, radios that are not beaconing, or deauthentication frames.',
    `Boundary: ${boundaryLabel(report.site.boundary, system)}. Last walked: ${report.site.lastWalk?.walkedAt ?? 'not walked yet'}. Generated ${report.generatedAt}.`,
    'Results with dates.',
    ...(results.length ? results : ['No radios were stored for this site.']),
    `Heard and expected: ${diff.heardAndExpected.length}. Heard and not on the list: ${diff.heardNotListed.length}. Expected and missing: ${diff.expectedMissing.length}.`,
    'Alert configuration.',
    `Critical findings notify the workspace: ${alerts.kinds.join('; ')}.`,
    `Destinations: ${destinations}. This workspace sends at most ${alerts.dailyCap} critical messages a day.`,
    'Findings.',
    ...diff.heardNotListed.map((beacon) => {
      const name = beacon.ssid.trim() || 'Hidden network'
      return `${name} (${beacon.security}) ${beacon.bssid} was heard and is not on the claim list.`
    }),
    ...diff.securityChanges.map((change) => {
      const name = change.beacon.ssid.trim() || 'Hidden network'
      return `${name} was heard as ${change.beacon.security}, baseline ${change.baseline}.`
    }),
    ...(report.site.events ?? []).map((event) => `${event.detail} First context ${event.at}.`),
    ...(report.highRisk.map((row) => `${row.name}: ${row.reason}`)),
    ...(report.dispositions.map((row) => `${row.name}: ${row.status}${row.note ? `. ${row.note}` : ''}`)),
    'Radio fingerprint.',
    ...(fingerprintsText.length ? fingerprintsText : ['No capability, OUI, or station-count fields were stored for the radios on this walk.']),
    'This report uses public beacons and the owned-network inventory already saved on this workspace. It does not open video, try passwords, or record traffic.',
  ]
}

export function pciReportText(report: SiteReport, alerts?: AlertConfiguration, fingerprints?: RadioFingerprint[], system: UnitSystem = 'metric'): string {
  return pciSections(report, alerts, fingerprints, system).join('\n\n')
}
