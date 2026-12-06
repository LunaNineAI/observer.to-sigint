import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { anchorRules, chooseBlocks, EXCLUSION_CAP, rulesAreSafe, type HostBlock } from '../shared/hostBlock.js'
import { scanProfiles, SWEEP_WINDOW_MS, type ScanTouch } from '../shared/intrusion.js'
import { isPrivateIpv4 } from '../shared/subnet.js'
import { currentPrivateLan } from './ownedLan.js'

const exec = promisify(execFile)

export interface RemotePrefs {
  brute: boolean
  addresses: boolean
  alerts: boolean
  exclusions: string[]
}

export interface RemoteStatus extends RemotePrefs {
  blocks: HostBlock[]
  note: string
}

const EMPTY: RemotePrefs = { brute: true, addresses: true, alerts: true, exclusions: [] }

function appleQuote(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function prefsFrom(value: Partial<RemotePrefs> | null): RemotePrefs {
  const exclusions = Array.isArray(value?.exclusions)
    ? [...new Set(value.exclusions.filter((ip): ip is string => typeof ip === 'string' && isPrivateIpv4(ip)))].slice(0, EXCLUSION_CAP)
    : []
  return {
    brute: value?.brute !== false,
    addresses: value?.addresses !== false,
    alerts: value?.alerts !== false,
    exclusions,
  }
}

function asTouch(value: unknown): ScanTouch | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<ScanTouch>
  if (typeof row.at !== 'string' || Number.isNaN(Date.parse(row.at))) return null
  if (typeof row.ip !== 'string' || !isPrivateIpv4(row.ip)) return null
  if (typeof row.profileId !== 'string' || row.profileId.length > 40) return null
  if (typeof row.port !== 'number' || !Number.isInteger(row.port)) return null
  if (row.outcome !== 'hit' && row.outcome !== 'attempted') return null
  const bytes = typeof row.bytes === 'number' && Number.isInteger(row.bytes) && row.bytes >= 0 && row.bytes <= 256 ? row.bytes : 0
  const transport = row.transport === 'tcp' || row.transport === 'udp' ? row.transport : undefined
  const decoyName = typeof row.decoyName === 'string' && row.decoyName.length > 0 && row.decoyName.length <= 80 ? row.decoyName : undefined
  return {
    at: new Date(row.at).toISOString(),
    ip: row.ip,
    profileId: row.profileId,
    port: row.port,
    outcome: row.outcome,
    bytes,
    ...(transport ? { transport } : {}),
    ...(decoyName ? { decoyName } : {}),
  }
}

async function privileged(script: string): Promise<boolean> {
  if (process.platform !== 'darwin') return false
  const source = `do shell script ${appleQuote(script)} with administrator privileges`
  try {
    await exec('/usr/bin/osascript', ['-e', source], { timeout: 180_000 })
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (/user cancel/i.test(message) || /-128/.test(message)) return false
    return false
  }
}

async function defaultGateway(): Promise<string | null> {
  try {
    const { stdout } = await exec('/sbin/route', ['-n', 'get', 'default'], { timeout: 2_000 })
    const match = stdout.match(/gateway:\s+(\d{1,3}(?:\.\d{1,3}){3})/)
    const ip = match?.[1] ?? ''
    return isPrivateIpv4(ip) ? ip : null
  } catch {
    return null
  }
}

function enableScript(rules: string, seconds: number): string | null {
  if (!rulesAreSafe(rules) || !Number.isInteger(seconds) || seconds < 1 || seconds > 900) return null
  return [
    'if [ ! -f /var/tmp/observer-block.token ]; then',
    'token=$(/sbin/pfctl -E 2>&1 | /usr/bin/awk \'/Token/ { print $NF }\')',
    'case "$token" in \'\'|*[!0-9]*) ;; *) printf %s "$token" > /var/tmp/observer-block.token ;; esac',
    'fi',
    "/bin/cat <<'OBSERVER_RULES' | /sbin/pfctl -a com.observer/block -f -",
    rules,
    'OBSERVER_RULES',
    'if [ -f /var/tmp/observer-block.pid ]; then kill "$(/bin/cat /var/tmp/observer-block.pid)" >/dev/null 2>&1 || true; fi',
    `/usr/bin/nohup /bin/sh -c 'sleep ${seconds}; /sbin/pfctl -a com.observer/block -F all >/dev/null 2>&1 || true; if [ -f /var/tmp/observer-block.token ]; then token=$(/bin/cat /var/tmp/observer-block.token); case "$token" in ""|*[!0-9]*) ;; *) /sbin/pfctl -X "$token" >/dev/null 2>&1 || true ;; esac; /bin/rm -f /var/tmp/observer-block.token; fi' >/dev/null 2>&1 &`,
    'echo $! > /var/tmp/observer-block.pid',
  ].join('\n')
}

const FLUSH_SCRIPT = [
  '/sbin/pfctl -a com.observer/block -F all >/dev/null 2>&1 || true',
  'if [ -f /var/tmp/observer-block.pid ]; then kill "$(/bin/cat /var/tmp/observer-block.pid)" >/dev/null 2>&1 || true; /bin/rm -f /var/tmp/observer-block.pid; fi',
  'if [ -f /var/tmp/observer-block.token ]; then token=$(/bin/cat /var/tmp/observer-block.token); case "$token" in \'\'|*[!0-9]*) ;; *) /sbin/pfctl -X "$token" >/dev/null 2>&1 || true ;; esac; /bin/rm -f /var/tmp/observer-block.token; fi',
].join('\n')

export function createRemoteAccess(userData: () => string) {
  let prefs = { ...EMPTY, exclusions: [] as string[] }
  let blocks: HostBlock[] = []
  let touches: ScanTouch[] = []
  let ports: number[] = []
  let note = ''
  let timer: NodeJS.Timeout | null = null
  let loaded = false
  let armed = false
  let gateway: string | null = null
  let gatewayAt = 0

  function file(): string {
    return join(userData(), 'remote-access.json')
  }

  function load(): void {
    if (loaded) return
    loaded = true
    try {
      prefs = prefsFrom(JSON.parse(readFileSync(file(), 'utf8')) as Partial<RemotePrefs>)
    } catch {
      prefs = { ...EMPTY, exclusions: [] }
    }
  }

  function save(): void {
    const directory = userData()
    mkdirSync(directory, { recursive: true })
    writeFileSync(file(), JSON.stringify({ brute: prefs.brute, addresses: prefs.addresses, alerts: prefs.alerts, exclusions: prefs.exclusions }), { mode: 0o600 })
  }

  function status(): RemoteStatus {
    load()
    const now = Date.now()
    blocks = blocks.filter((block) => block.until > now)
    return {
      brute: prefs.brute,
      addresses: prefs.addresses,
      alerts: prefs.alerts,
      exclusions: [...prefs.exclusions],
      blocks: blocks.map((block) => ({ ...block })),
      note,
    }
  }

  async function gatewayNow(): Promise<string | null> {
    if (Date.now() - gatewayAt < 5 * 60 * 1000) return gateway
    gateway = await defaultGateway()
    gatewayAt = Date.now()
    return gateway
  }

  function schedule(): void {
    if (timer) clearTimeout(timer)
    timer = null
    const next = blocks.reduce((soon, block) => Math.min(soon, block.until), Number.POSITIVE_INFINITY)
    if (!Number.isFinite(next)) return
    timer = setTimeout(() => {
      blocks = blocks.filter((block) => block.until > Date.now())
      void sync(true)
    }, Math.max(250, next - Date.now()))
  }

  async function flushPrivileged(): Promise<boolean> {
    const ok = await privileged(FLUSH_SCRIPT)
    if (ok) {
      armed = false
      note = ''
    } else note = 'The block was not removed.'
    return ok
  }

  async function sync(prompt: boolean): Promise<void> {
    load()
    const now = Date.now()
    blocks = blocks.filter((block) => block.until > now)
    const self = currentPrivateLan()?.address ?? ''
    const rules = anchorRules({
      blocks,
      self,
      gateway: await gatewayNow(),
      exclusions: prefs.exclusions,
      decoyPorts: ports,
    })
    if (!rules) {
      if (armed) await flushPrivileged()
      schedule()
      return
    }
    if (!prompt) {
      schedule()
      return
    }
    const latest = blocks.reduce((late, block) => Math.max(late, block.until), now)
    const seconds = Math.min(900, Math.max(1, Math.ceil((latest - Date.now()) / 1000)))
    const script = enableScript(rules, seconds)
    if (!script) {
      note = 'The block was not applied.'
      schedule()
      return
    }
    const applied = await privileged(script)
    armed = applied || armed
    note = applied ? '' : 'The administrator dialog was canceled. The decoy ports stay open.'
    blocks = blocks.map((block) => ({ ...block, applied: applied ? true : block.applied }))
    schedule()
  }

  return {
    status,
    async update(value: unknown): Promise<RemoteStatus> {
      load()
      const patch = value && typeof value === 'object' ? value as Partial<RemotePrefs> : {}
      prefs = prefsFrom({
        brute: typeof patch.brute === 'boolean' ? patch.brute : prefs.brute,
        addresses: typeof patch.addresses === 'boolean' ? patch.addresses : prefs.addresses,
        alerts: typeof patch.alerts === 'boolean' ? patch.alerts : prefs.alerts,
        exclusions: Array.isArray(patch.exclusions) ? patch.exclusions : prefs.exclusions,
      })
      save()
      blocks = blocks.filter((block) => {
        if (prefs.exclusions.includes(block.ip)) return false
        if (block.pattern === 'sweep') return prefs.addresses
        return prefs.brute || prefs.addresses
      })
      await sync(true)
      return status()
    },
    async note(connections: unknown, names: unknown): Promise<RemoteStatus> {
      load()
      const rows = Array.isArray(connections) ? connections.flatMap((item) => {
        const touch = asTouch(item)
        return touch ? [touch] : []
      }) : []
      const now = Date.now()
      touches = [...touches, ...rows].filter((row) => now - Date.parse(row.at) <= SWEEP_WINDOW_MS).slice(-400)
      const named: Record<string, string | null> = {}
      if (Array.isArray(names)) {
        for (const item of names) {
          if (!item || typeof item !== 'object') continue
          const row = item as { ip?: unknown; name?: unknown }
          if (typeof row.ip !== 'string' || !isPrivateIpv4(row.ip)) continue
          named[row.ip] = typeof row.name === 'string' && row.name.length <= 80 ? row.name : null
        }
      }
      const fresh = chooseBlocks({
        profiles: scanProfiles(touches, new Date(now).toISOString()),
        now,
        self: currentPrivateLan()?.address ?? '',
        gateway: await gatewayNow(),
        exclusions: prefs.exclusions,
        blockSweeps: prefs.addresses,
        blockBrute: prefs.brute || prefs.addresses,
        names: named,
      })
      let changed = false
      for (const block of fresh) {
        if (blocks.some((item) => item.ip === block.ip && item.until > now)) continue
        blocks.push(block)
        changed = true
      }
      if (changed) await sync(true)
      else schedule()
      return status()
    },
    async setPorts(next: readonly number[]): Promise<void> {
      const safe = next.filter((port) => Number.isInteger(port) && port >= 1024 && port <= 65535)
      const same = safe.length === ports.length && safe.every((port, index) => port === ports[index])
      ports = safe
      if (!same && blocks.some((block) => block.until > Date.now())) await sync(true)
    },
    async clear(): Promise<void> {
      blocks = []
      ports = []
      if (timer) clearTimeout(timer)
      timer = null
      if (armed) await flushPrivileged()
    },
    release(): void {
      blocks = []
      touches = []
      if (timer) clearTimeout(timer)
      timer = null
      armed = false
      if (process.platform === 'darwin') {
        void exec('/sbin/pfctl', ['-a', 'com.observer/block', '-F', 'all']).catch(() => undefined)
      }
    },
  }
}
