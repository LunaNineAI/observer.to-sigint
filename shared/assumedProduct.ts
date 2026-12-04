import type { DeviceCategory } from './types.js'

export type AssumedBasis = 'address prefix' | 'service' | 'name'
export type AssumedConfidence = 'low' | 'medium'

export interface AssumedProduct {
  manufacturer: string | null
  product: string | null
  category: DeviceCategory
  confidence: AssumedConfidence
  basis: AssumedBasis
}

export interface WifiIdentity {
  bssid: string
  ssid: string
  hidden?: boolean
  vendorOuis?: string[]
}

export interface BluetoothIdentity {
  address: string
  addressType?: 'public' | 'random' | null
  name?: string | null
  serviceUuids?: string[]
}

interface PrefixHit {
  manufacturer: string
  category: DeviceCategory
  product: string | null
}

interface NameRule {
  pattern: RegExp
  product: string
  category: DeviceCategory
}

const MAC = /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i

/** Common public assignments. An unknown prefix stays unlabeled. */
const PREFIXES: Record<string, PrefixHit> = {
  '00:03:93': { manufacturer: 'Apple', category: 'Computer', product: null },
  '00:0a:95': { manufacturer: 'Apple', category: 'Computer', product: null },
  '00:17:f2': { manufacturer: 'Apple', category: 'Computer', product: null },
  '00:1e:c2': { manufacturer: 'Apple', category: 'Computer', product: null },
  '28:cf:e9': { manufacturer: 'Apple', category: 'Computer', product: null },
  '3c:15:c2': { manufacturer: 'Apple', category: 'Computer', product: null },
  'a4:83:e7': { manufacturer: 'Apple', category: 'Computer', product: null },
  'f0:18:98': { manufacturer: 'Apple', category: 'Computer', product: null },
  '00:12:47': { manufacturer: 'Samsung', category: 'Phone', product: null },
  '00:16:6b': { manufacturer: 'Samsung', category: 'Phone', product: null },
  '84:25:db': { manufacturer: 'Samsung', category: 'Phone', product: null },
  '3c:5a:b4': { manufacturer: 'Google', category: 'Computer', product: null },
  '54:60:09': { manufacturer: 'Google', category: 'Computer', product: null },
  'f4:f5:d8': { manufacturer: 'Google', category: 'Computer', product: null },
  '18:b4:30': { manufacturer: 'Nest', category: 'Home Appliance', product: null },
  '64:16:66': { manufacturer: 'Nest', category: 'Home Appliance', product: null },
  '40:b4:cd': { manufacturer: 'Amazon', category: 'Audio', product: null },
  '68:54:fd': { manufacturer: 'Amazon', category: 'Audio', product: null },
  '74:c2:46': { manufacturer: 'Amazon', category: 'Audio', product: null },
  'f0:f0:a4': { manufacturer: 'Amazon', category: 'Audio', product: null },
  '08:05:81': { manufacturer: 'Roku', category: 'TV', product: 'streaming player' },
  'b0:a7:37': { manufacturer: 'Roku', category: 'TV', product: 'streaming player' },
  'cc:6d:a0': { manufacturer: 'Roku', category: 'TV', product: 'streaming player' },
  'd8:31:34': { manufacturer: 'Roku', category: 'TV', product: 'streaming player' },
  '00:0e:58': { manufacturer: 'Sonos', category: 'Audio', product: 'speaker' },
  '5c:aa:fd': { manufacturer: 'Sonos', category: 'Audio', product: 'speaker' },
  'b8:e9:37': { manufacturer: 'Sonos', category: 'Audio', product: 'speaker' },
  '04:52:c7': { manufacturer: 'Bose', category: 'Audio', product: 'speaker' },
  '00:14:38': { manufacturer: 'HP', category: 'Computer', product: null },
  '00:17:a4': { manufacturer: 'HP', category: 'Computer', product: null },
  '00:1e:0b': { manufacturer: 'HP', category: 'Computer', product: null },
  '00:1e:8f': { manufacturer: 'Canon', category: 'Printer', product: null },
  '00:00:48': { manufacturer: 'Epson', category: 'Printer', product: null },
  '00:1b:a9': { manufacturer: 'Brother', category: 'Printer', product: null },
  '00:00:0c': { manufacturer: 'Cisco', category: 'Access Point', product: 'access point' },
  '00:18:0a': { manufacturer: 'Meraki', category: 'Access Point', product: 'access point' },
  '00:15:6d': { manufacturer: 'Ubiquiti', category: 'Access Point', product: 'access point' },
  '24:5a:4c': { manufacturer: 'Ubiquiti', category: 'Access Point', product: 'access point' },
  'b4:fb:e4': { manufacturer: 'Ubiquiti', category: 'Access Point', product: 'access point' },
  'fc:ec:da': { manufacturer: 'Ubiquiti', category: 'Access Point', product: 'access point' },
  '24:0a:c4': { manufacturer: 'Espressif', category: 'Industrial', product: null },
  '30:ae:a4': { manufacturer: 'Espressif', category: 'Industrial', product: null },
  'a4:cf:12': { manufacturer: 'Espressif', category: 'Industrial', product: null },
  'b8:27:eb': { manufacturer: 'Raspberry Pi', category: 'Computer', product: null },
  'dc:a6:32': { manufacturer: 'Raspberry Pi', category: 'Computer', product: null },
  'e4:5f:01': { manufacturer: 'Raspberry Pi', category: 'Computer', product: null },
}

const SERVICES: Record<string, PrefixHit> = {
  '0000feed-0000-1000-8000-00805f9b34fb': { manufacturer: 'Tile', category: 'Beacon', product: 'tracker' },
  '0000feaa-0000-1000-8000-00805f9b34fb': { manufacturer: 'Google', category: 'Beacon', product: 'beacon' },
}

const NAME_RULES: Record<string, NameRule[]> = {
  Apple: [
    { pattern: /\biphone\b/i, product: 'iPhone', category: 'Phone' },
    { pattern: /\bipad\b/i, product: 'iPad', category: 'Tablet' },
    { pattern: /\b(?:macbook|imac|mac mini|mac studio)\b/i, product: 'Mac', category: 'Computer' },
    { pattern: /\bairpods\b/i, product: 'AirPods', category: 'Audio' },
    { pattern: /\bhomepod\b/i, product: 'HomePod', category: 'Audio' },
    { pattern: /\bapple\s*tv\b/i, product: 'Apple TV', category: 'TV' },
    { pattern: /\bapple\s*watch\b/i, product: 'Apple Watch', category: 'Wearable' },
  ],
  Samsung: [
    { pattern: /\bgalaxy\s*tab\b/i, product: 'Galaxy Tab', category: 'Tablet' },
    { pattern: /\bgalaxy\b/i, product: 'Galaxy phone', category: 'Phone' },
  ],
  Google: [
    { pattern: /\b(?:chromecast|google\s*tv)\b/i, product: 'Chromecast', category: 'TV' },
    { pattern: /\bnest\s*(?:cam|camera|doorbell)\b/i, product: 'Nest camera', category: 'Camera' },
    { pattern: /\bnest\b/i, product: 'Nest', category: 'Home Appliance' },
  ],
  Nest: [
    { pattern: /\b(?:cam|camera|doorbell)\b/i, product: 'camera', category: 'Camera' },
    { pattern: /\bthermostat\b/i, product: 'thermostat', category: 'Home Appliance' },
  ],
  Amazon: [
    { pattern: /\b(?:echo|alexa)\b/i, product: 'Echo', category: 'Audio' },
    { pattern: /\b(?:fire\s*tv|firetv)\b/i, product: 'Fire TV', category: 'TV' },
    { pattern: /\bkindle\b/i, product: 'Kindle', category: 'Tablet' },
    { pattern: /\bring\b/i, product: 'Ring', category: 'Camera' },
  ],
  HP: [
    { pattern: /\b(?:envy|laserjet|officejet|deskjet|pagewide|print)\b/i, product: 'printer', category: 'Printer' },
  ],
  Canon: [
    { pattern: /\b(?:pixma|imagerunner|printer|print)\b/i, product: 'printer', category: 'Printer' },
  ],
  Epson: [
    { pattern: /\b(?:workforce|ecotank|printer|print)\b/i, product: 'printer', category: 'Printer' },
  ],
  Brother: [
    { pattern: /\b(?:mfc-|dcp-|hl-|printer|print)\b/i, product: 'printer', category: 'Printer' },
  ],
}

export function universalPrefix(address: string): string | null {
  const mac = address.trim().toLowerCase()
  if (!MAC.test(mac)) return null
  const first = Number.parseInt(mac.slice(0, 2), 16)
  if (!Number.isInteger(first) || (first & 0x01) !== 0 || (first & 0x02) !== 0) return null
  return mac.slice(0, 8)
}

function prefixKey(value: string): string | null {
  const hex = value.trim().toLowerCase().replace(/[^0-9a-f]/g, '')
  if (hex.length < 6) return null
  return `${hex.slice(0, 2)}:${hex.slice(2, 4)}:${hex.slice(4, 6)}`
}

function serviceKey(value: string): string | null {
  const text = value.trim().toLowerCase()
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(text)) return text
  const short = /^(?:0x)?([0-9a-f]{4})$/.exec(text)
  if (!short) return null
  return `0000${short[1]}-0000-1000-8000-00805f9b34fb`
}

function fromPrefix(value: string | null): PrefixHit | null {
  if (!value) return null
  return PREFIXES[value] ?? null
}

function refine(hit: PrefixHit, name: string | null, basis: AssumedBasis): AssumedProduct {
  const rules = NAME_RULES[hit.manufacturer] ?? []
  for (const rule of rules) {
    if (name && rule.pattern.test(name)) {
      return {
        manufacturer: hit.manufacturer,
        product: rule.product,
        category: rule.category,
        confidence: 'medium',
        basis: 'name',
      }
    }
  }
  return {
    manufacturer: hit.manufacturer,
    product: hit.product,
    category: hit.category,
    confidence: hit.product ? 'medium' : 'low',
    basis,
  }
}

export function assumeWifi(radio: WifiIdentity): AssumedProduct | null {
  const hardware = fromPrefix(universalPrefix(radio.bssid))
  const vendor = hardware
    ? null
    : (radio.vendorOuis ?? []).map((oui) => fromPrefix(prefixKey(oui))).find((hit) => hit != null) ?? null
  const hit = hardware ?? vendor
  if (!hit) return null
  const name = radio.hidden || !radio.ssid.trim() ? null : radio.ssid.trim()
  return refine(hit, name, 'address prefix')
}

export function assumeBluetooth(radio: BluetoothIdentity): AssumedProduct | null {
  const hardware = radio.addressType === 'random' ? null : fromPrefix(universalPrefix(radio.address))
  const service = hardware
    ? null
    : (radio.serviceUuids ?? []).map((uuid) => SERVICES[serviceKey(uuid) ?? '']).find((hit) => hit != null) ?? null
  const hit = hardware ?? service
  if (!hit) return null
  const name = radio.name?.trim() || null
  return refine(hit, name, hardware ? 'address prefix' : 'service')
}

export function bestAssumed(products: readonly (AssumedProduct | null)[]): AssumedProduct | null {
  let best: AssumedProduct | null = null
  let rank = -1
  for (const product of products) {
    if (!product) continue
    const score = (product.confidence === 'medium' ? 4 : 0) + (product.product ? 2 : 0) + (product.manufacturer ? 1 : 0)
    if (score > rank) {
      best = product
      rank = score
    }
  }
  return best
}

export function assumedLine(
  product: AssumedProduct | null,
  enrichments: readonly { confidence?: string; status?: string; manufacturer?: string | null; model?: string | null }[] = [],
): string | null {
  const dossier = enrichments.some((item) => (
    (item.confidence === 'medium' || item.confidence === 'high')
    && item.status === 'complete'
    && Boolean(item.manufacturer || item.model)
  ))
  if (dossier || !product) return null
  if (product.product) {
    const label = [product.manufacturer, product.product].filter(Boolean).join(' ')
    return `Assumed: ${label}`
  }
  if (product.manufacturer) return `Assumed maker: ${product.manufacturer}`
  return null
}
