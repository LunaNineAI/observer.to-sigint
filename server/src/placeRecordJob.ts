import { dispositionOpen, siteEventId } from '../../shared/disposition.js'
import { SECURITY_CHECKS } from '../../shared/macSecurity.js'
import {
  buildFactSheet,
  composeRecord,
  factPrompt,
  recordDue,
  runAllowed,
  sheetForSite,
  type FactOwnedChange,
  type PlaceFactInput,
  type PlaceRecordRun,
} from '../../shared/placeRecord.js'
import type { Store } from './store.js'
import { newRunId } from './placeRuns.js'
import { requestPlaceProse } from './placeWriter.js'

const SITE_CAP = 8
const USER_CAP = 20

export function acceptedMacChecks(value: unknown): { id: string; secure: false }[] | null {
  if (value == null) return null
  if (!Array.isArray(value) || value.length > SECURITY_CHECKS.length) return null
  const checks: { id: string; secure: false }[] = []
  for (const row of value) {
    if (!row || typeof row !== 'object') return null
    const item = row as { id?: unknown; secure?: unknown }
    if (typeof item.id !== 'string' || item.secure !== false) return null
    if (!SECURITY_CHECKS.some((check) => check.id === item.id)) return null
    if (checks.some((check) => check.id === item.id)) continue
    checks.push({ id: item.id, secure: false })
  }
  return checks
}

export async function writePlaceRecords(
  store: Store,
  options: { userId?: string; macChecks?: { id: string; secure: boolean }[] | null; manual?: boolean } = {},
): Promise<PlaceRecordRun[]> {
  const users = options.userId
    ? [options.userId]
    : (await store.criticalRecipients()).slice(0, USER_CAP).map((user) => user.id)
  const written: PlaceRecordRun[] = []
  for (const userId of users) {
    const runs = await writeUser(store, userId, options.macChecks ?? null, options.manual === true)
    written.push(...runs)
  }
  return written
}

async function writeUser(
  store: Store,
  userId: string,
  macChecks: { id: string; secure: boolean }[] | null,
  manual: boolean,
): Promise<PlaceRecordRun[]> {
  const input = await factsFor(store, userId, macChecks)
  const sheet = buildFactSheet(input)
  const existing = await store.placeRecords(userId)
  const now = Date.parse(input.now)
  const sites = input.sites.slice(0, SITE_CAP)
  const runs: PlaceRecordRun[] = []
  const claimed = new Set(sites.flatMap((site) => site.claims.map((claim) => claim.ssid.trim().toLowerCase())))
  const networks = (await store.catalog(userId)).filter((network) => claimed.has(network.ssid.trim().toLowerCase()))
  await store.enqueueEnrichmentRecords(networks, []).catch(() => undefined)
  for (const site of sites) {
    const prior = existing.find((run) => run.siteId === site.id) ?? null
    const critical = newestCritical(site, input)
    const weekly = recordDue({ now, lastBuiltAt: prior?.builtAt ?? null, criticalOpenAt: critical })
    const retryProse = prior != null
      && prior.prose === 'unavailable'
      && Boolean(process.env.DEEPSEEK_API_KEY?.trim())
      && runAllowed(prior.builtAt, now)
    const due = manual ? runAllowed(prior?.builtAt ?? null, now) : weekly || retryProse
    if (!due) {
      if (prior && manual) runs.push(prior)
      continue
    }
    const siteSheet = sheetForSite(sheet, site.id)
    const prose = await proseFor(store, factPrompt(siteSheet))
    const composed = composeRecord(siteSheet, prose?.parsed ?? null, {
      at: input.now,
      model: prose?.model ?? null,
      cacheHit: prose?.cacheHit ?? false,
    })
    const run: PlaceRecordRun = { ...composed, id: newRunId(), siteId: site.id, builtAt: input.now }
    await store.savePlaceRecord(userId, run)
    runs.push(run)
  }
  return runs
}

async function factsFor(
  store: Store,
  userId: string,
  macChecks: { id: string; secure: boolean }[] | null,
): Promise<PlaceFactInput> {
  const [sites, networks, dispositions, changes, hosts] = await Promise.all([
    store.sites(userId),
    store.catalog(userId),
    store.dispositions(userId),
    store.lanChanges(userId),
    store.lanHosts(userId),
  ])
  return {
    now: new Date().toISOString(),
    sites,
    networks: networks.map((network) => ({
      ssid: network.ssid,
      security: network.security,
      supportStatus: network.enrichment?.supportStatus ?? null,
      newestRelease: network.enrichment?.newestRelease?.version ?? null,
      riskLevel: network.enrichment?.risk.level ?? null,
    })),
    dispositions,
    ownedChanges: changes.map((change): FactOwnedChange => ({
      kind: change.kind,
      name: change.name,
    })),
    ownedHosts: hosts,
    macChecks,
  }
}

function newestCritical(
  site: PlaceFactInput['sites'][number],
  input: PlaceFactInput,
): string | null {
  let newest: string | null = null
  for (const event of site.events ?? []) {
    if (event.severity !== 'critical') continue
    const id = siteEventId(site.id, event)
    const disposition = input.dispositions.find((row) => row.kind === 'site_event' && row.id === id)
    if (disposition && !dispositionOpen(disposition.status)) continue
    if (!newest || Date.parse(event.at) > Date.parse(newest)) newest = event.at
  }
  return newest
}

async function proseFor(
  store: Store,
  prompt: string,
): Promise<{ parsed: unknown; cacheHit: boolean; model: string } | null> {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim()
  if (!apiKey) return null
  try {
    return await requestPlaceProse({
      apiKey,
      prompt,
      model: process.env.DEEPSEEK_MODEL,
      cache: {
        get: (request) => store.readDeepSeekCall('response', request),
        put: (request, response) => store.writeDeepSeekCall('response', request, response),
      },
    })
  } catch (error) {
    console.error('place record prose failed', error instanceof Error ? error.message : error)
    return null
  }
}
