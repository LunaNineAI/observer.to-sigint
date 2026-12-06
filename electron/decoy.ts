import { createServer, type Server, type Socket } from 'node:net'
import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { spawn, type ChildProcess } from 'node:child_process'
import {
  announcedNameOk,
  decoyProfile,
  sameSubnet,
  SOURCE_CAP,
  type DecoyOutcome,
} from '../shared/intrusion.js'
import { isPrivateIpv4 } from '../shared/subnet.js'

export interface DecoyBind {
  profileId: string
  name: string | null
  port: number
  transport: 'tcp' | 'udp'
}

export interface DecoyHeard {
  at: string
  ip: string
  profileId: string
  decoyName: string
  port: number
  outcome: DecoyOutcome
  bytes: number
  transport: 'tcp' | 'udp'
}

export interface DecoySession {
  bound: DecoyBind[]
  drain(): DecoyHeard[]
  stop(): Promise<void>
}

interface Open {
  profileId: string
  name: string | null
  port: number
  transport: 'tcp' | 'udp'
  server?: Server
  udp?: UdpSocket
}

export async function startDecoys(options: {
  address: string
  prefix: number
  decoys: { profileId: string; name: string | null }[]
  testLocal?: boolean
  portOverride?: number
}): Promise<DecoySession> {
  if (options.testLocal) {
    if (options.address !== '127.0.0.1') throw new Error('The test listener binds 127.0.0.1 only.')
  } else if (!isPrivateIpv4(options.address) || options.address === '0.0.0.0') {
    throw new Error('Connect to a private network you own.')
  }
  const heard: DecoyHeard[] = []
  const counts = new Map<string, { at: number; count: number }>()
  const open: Open[] = []
  const wanted = options.decoys.slice(0, 10)
  for (const decoy of wanted) {
    const profile = decoyProfile(decoy.profileId)
    if (!profile?.selectable) continue
    if (!announcedNameOk(decoy.profileId, decoy.name)) continue
    const sockets = options.testLocal && options.portOverride != null
      ? [{ port: options.portOverride, transport: 'tcp' as const }]
      : profile.livePorts
    for (const socket of sockets) {
      if (socket.port > 0 && socket.port < 1024) continue
      if (socket.port > 65535) continue
      const entry: Open = { profileId: profile.id, name: decoy.name, port: socket.port, transport: socket.transport }
      try {
        if (socket.transport === 'udp') await bindUdp(entry, options, heard, counts)
        else await bindTcp(entry, options, heard, counts)
        open.push(entry)
      } catch {
        entry.server?.close()
        entry.udp?.close()
      }
      if (options.testLocal && options.portOverride != null) break
    }
    if (options.testLocal && options.portOverride != null && open.length) break
  }
  return {
    bound: open.map((item) => {
      const address = item.server?.address()
      const port = address && typeof address === 'object' ? address.port : item.port
      return { profileId: item.profileId, name: item.name, port, transport: item.transport }
    }),
    drain: () => heard.splice(0, heard.length),
    stop: async () => {
      await Promise.all(open.map((item) => new Promise<void>((resolve) => {
        if (item.server) item.server.close(() => resolve())
        else if (item.udp) item.udp.close(() => resolve())
        else resolve()
      })))
    },
  }
}

function admit(ip: string, options: { address: string; prefix: number; testLocal?: boolean }): boolean {
  const source = ip.replace(/^::ffff:/, '')
  if (!source) return false
  if (options.testLocal) return source === '127.0.0.1'
  if (source === options.address || !isPrivateIpv4(source)) return false
  return sameSubnet(source, options.address, options.prefix)
}

function capped(ip: string, counts: Map<string, { at: number; count: number }>): boolean {
  const now = Date.now()
  const found = counts.get(ip)
  if (!found || now - found.at > 60_000) {
    counts.set(ip, { at: now, count: 1 })
    return false
  }
  found.count += 1
  return found.count > SOURCE_CAP
}

function remember(
  heard: DecoyHeard[],
  entry: Open,
  ip: string,
  outcome: DecoyOutcome,
  bytes: number,
): void {
  heard.push({
    at: new Date().toISOString(),
    ip: ip.replace(/^::ffff:/, ''),
    profileId: entry.profileId,
    decoyName: entry.name ?? decoyProfile(entry.profileId)?.label ?? entry.profileId,
    port: entry.port,
    outcome,
    bytes,
    transport: entry.transport,
  })
  if (heard.length > 400) heard.splice(0, heard.length - 400)
}

function bindTcp(
  entry: Open,
  options: { address: string; prefix: number; testLocal?: boolean },
  heard: DecoyHeard[],
  counts: Map<string, { at: number; count: number }>,
): Promise<void> {
  const server = createServer()
  entry.server = server
  server.on('connection', (socket) => onTcp(socket, entry, options, heard, counts))
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host: options.address, port: entry.port, ipv6Only: false }, () => {
      server.off('error', reject)
      server.on('error', () => undefined)
      const assigned = server.address()
      if (assigned && typeof assigned === 'object') entry.port = assigned.port
      resolve()
    })
  })
}

function onTcp(
  socket: Socket,
  entry: Open,
  options: { address: string; prefix: number; testLocal?: boolean },
  heard: DecoyHeard[],
  counts: Map<string, { at: number; count: number }>,
): void {
  const ip = socket.remoteAddress ?? ''
  let recorded = false
  let bytes = 0
  const finish = (outcome: DecoyOutcome) => {
    if (recorded) return
    recorded = true
    if (admit(ip, options)) remember(heard, entry, ip, outcome, bytes)
    socket.destroy()
  }
  if (!admit(ip, options) || capped(ip.replace(/^::ffff:/, ''), counts)) {
    finish('attempted')
    return
  }
  socket.setTimeout(1500)
  socket.on('data', (chunk) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    const room = 256 - bytes
    if (room > 0) bytes += Math.min(room, buffer.length)
    buffer.fill(0)
    if (bytes >= 256) finish('hit')
  })
  socket.on('timeout', () => finish('hit'))
  socket.on('end', () => finish('hit'))
  socket.on('error', () => finish('hit'))
  socket.on('close', () => finish('hit'))
}

function bindUdp(
  entry: Open,
  options: { address: string; prefix: number; testLocal?: boolean },
  heard: DecoyHeard[],
  counts: Map<string, { at: number; count: number }>,
): Promise<void> {
  const udp = createSocket('udp4')
  entry.udp = udp
  udp.on('message', (message, remote) => {
    const ip = remote.address
    const buffer = Buffer.isBuffer(message) ? message : Buffer.from(message)
    const size = Math.min(256, buffer.length)
    buffer.fill(0)
    if (!admit(ip, options)) return
    const outcome: DecoyOutcome = capped(ip, counts) ? 'attempted' : 'hit'
    remember(heard, entry, ip, outcome, size)
  })
  return new Promise((resolve, reject) => {
    udp.once('error', reject)
    udp.bind({ address: options.address, port: entry.port }, () => {
      udp.off('error', reject)
      udp.on('error', () => undefined)
      resolve()
    })
  })
}

export function announceDecoys(interfaceName: string, items: { name: string; port: number }[]): { stop(): void } {
  if (!/^[A-Za-z0-9]+$/.test(interfaceName)) return { stop() {} }
  const children: ChildProcess[] = []
  for (const item of items) {
    if (!item.name || item.port < 1024 || item.port > 65535) continue
    if (!/^[A-Za-z0-9][A-Za-z0-9 -]{0,78}$/.test(item.name)) continue
    const command = process.platform === 'linux' ? 'avahi-publish-service' : 'dns-sd'
    const args = process.platform === 'linux'
      ? [item.name, '_device-info._tcp', String(item.port)]
      : ['-i', interfaceName, '-R', item.name, '_device-info._tcp', 'local', String(item.port)]
    const child = spawn(command, args, {
      stdio: 'ignore',
    })
    child.on('error', () => undefined)
    children.push(child)
  }
  return {
    stop() {
      for (const child of children) child.kill()
    },
  }
}
