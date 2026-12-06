import { execFile } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { promisify } from 'node:util'
import { catalogFromLan, type SubnetCatalog } from '../shared/ownedNetwork.js'
import {
  chooseLanInterface,
  isPrivateIpv4,
  isTunnelName,
  netmaskToPrefix,
  normalizeMac,
  planSubnet,
  type LanCandidate,
} from '../shared/subnet.js'

const exec = promisify(execFile)
const PING_WIDTH = 24

export function currentPrivateLan(): { name: string; address: string; prefix: number; mac: string | null } | null {
  const chosen = chooseLanInterface(lanCandidates(), 'en0')
  if (!chosen || !isPrivateIpv4(chosen.address)) return null
  return { name: chosen.name, address: chosen.address, prefix: chosen.prefix, mac: chosen.mac }
}

export async function catalogThisLan(): Promise<SubnetCatalog> {
  const chosen = currentPrivateLan()
  if (!chosen) {
    throw new Error('Connect to a private network you own to catalog its addresses.')
  }
  const plan = planSubnet(chosen.address, chosen.prefix)
  if (!plan) throw new Error('Connect to a private network you own to catalog its addresses.')
  const targets = plan.addresses.filter((item) => item.role === 'host' && isPrivateIpv4(item.ip)).map((item) => item.ip)
  const answered = await pingAll(targets)
  let arpText = ''
  try {
    const result = await exec('arp', ['-a'], { timeout: 3_000 })
    arpText = result.stdout
  } catch {
    arpText = ''
  }
  const catalog = catalogFromLan({
    address: chosen.address,
    prefix: chosen.prefix,
    mac: chosen.mac,
    name: null,
    arpText,
    answered,
  })
  if (!catalog) throw new Error('Connect to a private network you own to catalog its addresses.')
  return catalog
}

function lanCandidates(): LanCandidate[] {
  const found: LanCandidate[] = []
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (String(entry.family) !== 'IPv4') continue
      const prefix = entry.cidr?.includes('/') ? Number(entry.cidr.split('/')[1]) : netmaskToPrefix(entry.netmask)
      if (prefix == null || !Number.isInteger(prefix)) continue
      found.push({
        name,
        address: entry.address,
        prefix,
        mac: normalizeMac(entry.mac),
        internal: entry.internal,
        tunnel: isTunnelName(name),
      })
    }
  }
  return found
}

async function pingAll(ips: string[]): Promise<string[]> {
  const present: string[] = []
  let cursor = 0
  async function worker(): Promise<void> {
    while (cursor < ips.length) {
      const ip = ips[cursor]
      cursor += 1
      if (ip && await pingOne(ip)) present.push(ip)
    }
  }
  await Promise.all(Array.from({ length: Math.min(PING_WIDTH, ips.length) }, () => worker()))
  return present
}

export function pingArgs(ip: string, platform = process.platform): string[] {
  const wait = platform === 'linux' ? '1' : '300'
  return ['-n', '-c', '1', '-W', wait, ip]
}

async function pingOne(ip: string): Promise<boolean> {
  if (!isPrivateIpv4(ip)) return false
  try {
    await exec('ping', pingArgs(ip), { timeout: 1500 })
    return true
  } catch {
    return false
  }
}
