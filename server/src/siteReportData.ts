import { groupAccessPoints, groupAdvertisers } from '../../shared/accessPoints.js'
import { dispositionOpen } from '../../shared/disposition.js'
import type { Disposition } from '../../shared/disposition.js'
import { DEFAULT_ALERT_KINDS, CRITICAL_DAILY_CAP, pciReportText, type RadioFingerprint } from '../../shared/pciReport.js'
import { formatSpan, type UnitSystem } from '../../shared/units.js'
import { openBeacons, siteReportMarkdown, type SiteReport } from '../../shared/siteReport.js'
import type { SiteRecord } from '../../shared/sites.js'
import type { DeviceRecord, NetworkRecord } from './types.js'
import { renderPciPdf } from './pciPdf.js'
import type { Store } from './store.js'

export async function siteReportFor(store: Store, userId: string, siteId: string, system: UnitSystem = 'metric'): Promise<string | null> {
  const loaded = await loadSiteReport(store, userId, siteId, system)
  if (!loaded) return null
  return siteReportMarkdown(loaded.report, system)
}

export async function siteReportPdfFor(store: Store, userId: string, siteId: string, system: UnitSystem = 'metric'): Promise<Buffer | null> {
  const loaded = await loadSiteReport(store, userId, siteId, system)
  if (!loaded) return null
  const destinations = await store.destinationSummary(userId)
  const text = pciReportText(loaded.report, {
    kinds: DEFAULT_ALERT_KINDS,
    destinations: destinations.map((item) => item.kind),
    dailyCap: CRITICAL_DAILY_CAP,
  }, loaded.fingerprints, system)
  return renderPciPdf(text.split('\n\n'))
}

async function loadSiteReport(store: Store, userId: string, siteId: string, system: UnitSystem = 'metric'): Promise<{ report: SiteReport; fingerprints: RadioFingerprint[] } | null> {
  const site = (await store.sites(userId)).find((item) => item.id === siteId)
  if (!site) return null
  const [networks, devices, dispositions, ownedChanges] = await Promise.all([
    store.catalog(userId),
    store.devices(userId),
    store.dispositions(userId),
    store.lanChanges(userId),
  ])
  return {
    report: assembleReport(site, networks, devices, dispositions, ownedChanges),
    fingerprints: fingerprintsFor(site, networks, system),
  }
}

function fingerprintsFor(site: SiteRecord, networks: NetworkRecord[], system: UnitSystem): RadioFingerprint[] {
  const byBssid = new Map(networks.map((network) => [network.bssid.toLowerCase(), network]))
  return (site.radios ?? []).map((radio) => {
    const network = byBssid.get(radio.bssid)
    const area = radio.area
      ? `Approximate area from the walks, radius ${formatSpan(radio.area.radiusM, system)}. Transmit power is unknown.`
      : null
    return {
      ssid: radio.ssid,
      bssid: radio.bssid,
      vendorOuis: network?.vendorOuis ?? [],
      capabilities: network?.capabilities ?? '',
      wifiStandard: network?.wifiStandard ?? '',
      security: radio.security,
      channelWidthMhz: network?.channelWidthMhz ?? null,
      stationCount: network?.stationCount ?? null,
      areaLabel: area,
    }
  })
}

function assembleReport(
  site: SiteRecord,
  networks: NetworkRecord[],
  devices: DeviceRecord[],
  dispositions: Disposition[],
  ownedChanges: SiteReport['ownedChanges'],
): SiteReport {
  const heard = new Set(site.lastWalk?.heard.map((beacon) => beacon.bssid) ?? [])
  const heardDevices = new Set(site.lastWalk?.heardDevices.map((device) => device.address) ?? [])
  const accessPoints = groupAccessPoints(networks.filter((network) => heard.has(network.bssid)))
  const advertisers = groupAdvertisers(devices.filter((device) => heardDevices.has(device.address)))
  const saved = new Map(dispositions.map((item) => [`${item.kind}:${item.id}`, item]))
  const names = new Map<string, string>()
  const highRisk: SiteReport['highRisk'] = []
  for (const ap of accessPoints) {
    names.set(`ap:${ap.id}`, ap.label)
    const enrichment = ap.networks.find((network) => network.enrichment?.risk.level === 'high')?.enrichment
    const record = saved.get(`ap:${ap.id}`)
    if (!enrichment || (record && !dispositionOpen(record.status))) continue
    highRisk.push({
      name: ap.label,
      reason: enrichment.risk.reasons.find((item) => item.trim()) ?? 'Flagged from public support and vulnerability records',
      status: record?.status ?? null,
      note: record?.note ?? '',
    })
  }
  for (const group of advertisers) {
    names.set(`adv:${group.id}`, group.label)
    const enrichment = group.devices.find((device) => device.enrichment?.risk.level === 'high')?.enrichment
    const record = saved.get(`adv:${group.id}`)
    if (!enrichment || (record && !dispositionOpen(record.status))) continue
    highRisk.push({
      name: group.label,
      reason: enrichment.risk.reasons.find((item) => item.trim()) ?? 'Flagged from public support and vulnerability records',
      status: record?.status ?? null,
      note: record?.note ?? '',
    })
  }
  return {
    generatedAt: new Date().toISOString(),
    site,
    openNetworks: openBeacons(site.lastWalk?.heard ?? []),
    highRisk,
    dispositions: dispositions.flatMap((item) => {
      const name = names.get(`${item.kind}:${item.id}`)
      if (!name) return []
      return [{ name, status: item.status, note: item.note }]
    }),
    ownedChanges,
  }
}
