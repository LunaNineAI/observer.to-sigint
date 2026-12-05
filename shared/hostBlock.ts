import { isPrivateIpv4 } from './subnet.js'

export const BLOCK_MS = 15 * 60 * 1000
export const EXCLUSION_CAP = 8
export const BLOCK_ANCHOR = 'com.observer/block'

export interface HostBlock {
  ip: string
  pattern: 'sweep' | 'brute'
  until: number
  name: string | null
  summary: string
  applied: boolean
}

export function eligibleBlockIp(
  ip: string,
  self: string,
  gateway: string | null,
  exclusions: readonly string[],
): boolean {
  if (!isPrivateIpv4(ip) || !isPrivateIpv4(self)) return false
  if (ip === self) return false
  if (gateway != null && ip === gateway) return false
  if (exclusions.includes(ip)) return false
  return true
}

export function chooseBlocks(input: {
  profiles: readonly { ip: string; pattern: 'sweep' | 'brute'; summary: string }[]
  now: number
  self: string
  gateway: string | null
  exclusions: readonly string[]
  blockSweeps: boolean
  blockBrute: boolean
  names?: Readonly<Record<string, string | null>>
}): HostBlock[] {
  const byIp = new Map<string, { pattern: 'sweep' | 'brute'; summary: string }>()
  for (const profile of input.profiles) {
    const sweepAllowed = profile.pattern === 'sweep' && input.blockSweeps
    const bruteAllowed = profile.pattern === 'brute' && (input.blockBrute || input.blockSweeps)
    if (!sweepAllowed && !bruteAllowed) continue
    if (!eligibleBlockIp(profile.ip, input.self, input.gateway, input.exclusions)) continue
    const current = byIp.get(profile.ip)
    if (!current || profile.pattern === 'sweep') byIp.set(profile.ip, { pattern: profile.pattern, summary: profile.summary })
  }
  return [...byIp.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([ip, chosen]) => ({
      ip,
      pattern: chosen.pattern,
      until: input.now + BLOCK_MS,
      name: input.names?.[ip] ?? null,
      summary: chosen.summary,
      applied: false,
    }))
}

function portsOf(ports: readonly number[]): number[] {
  const unique = [...new Set(ports.filter((port) => Number.isInteger(port) && port >= 1024 && port <= 65535))]
  return unique.sort((a, b) => a - b)
}

export function anchorRules(input: {
  blocks: readonly { ip: string }[]
  self: string
  gateway: string | null
  exclusions: readonly string[]
  decoyPorts: readonly number[]
}): string {
  const sources = [...new Set(input.blocks.map((block) => block.ip))]
    .filter((ip) => eligibleBlockIp(ip, input.self, input.gateway, input.exclusions))
    .sort((a, b) => a.localeCompare(b))
  if (!sources.length || !isPrivateIpv4(input.self)) return ''
  const ports = portsOf(input.decoyPorts)
  const pass = ports.length
    ? sources.map((ip) => `pass in quick inet proto { tcp, udp } from ${ip} to ${input.self} port { ${ports.join(', ')} }`)
    : []
  const drop = sources.map((ip) => `block drop in quick inet from ${ip} to ${input.self}`)
  return [...pass, ...drop].join('\n')
}

export function rulesAreSafe(rules: string): boolean {
  if (!rules || rules.length > 8000) return false
  const lines = rules.split('\n')
  if (lines.length === 0 || lines.length > 40) return false
  let sawBlock = false
  for (const line of lines) {
    if (!line || line.length > 500) return false
    const pass = /^pass in quick inet proto \{ tcp, udp \} from (\d{1,3}(?:\.\d{1,3}){3}) to (\d{1,3}(?:\.\d{1,3}){3}) port \{ (\d+(?:, \d+)*) \}$/.exec(line)
    const block = /^block drop in quick inet from (\d{1,3}(?:\.\d{1,3}){3}) to (\d{1,3}(?:\.\d{1,3}){3})$/.exec(line)
    if (pass) {
      if (sawBlock) return false
      if (!isPrivateIpv4(pass[1] ?? '') || !isPrivateIpv4(pass[2] ?? '')) return false
      const ports = (pass[3] ?? '').split(', ').map((port) => Number(port))
      if (ports.some((port) => !Number.isInteger(port) || port < 1024 || port > 65535)) return false
      const sorted = [...ports].sort((a, b) => a - b)
      if (ports.some((port, index) => port !== sorted[index])) return false
      continue
    }
    if (block) {
      sawBlock = true
      if (!isPrivateIpv4(block[1] ?? '') || !isPrivateIpv4(block[2] ?? '')) return false
      continue
    }
    return false
  }
  return sawBlock
}
