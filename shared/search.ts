export const SEARCH_TABS = [
  'range',
  'map',
  'field',
  'open',
  'log',
  'sites',
  'changes',
  'owned',
  'mac',
  'processes',
  'connections',
] as const

export type SearchTab = (typeof SEARCH_TABS)[number]

export const SEARCH_TAB_LABEL: Record<SearchTab, string> = {
  range: 'In range',
  map: 'Map',
  field: 'Field',
  open: 'Open',
  log: 'Log',
  sites: 'Sites',
  changes: 'Changes',
  owned: 'Network you own',
  mac: 'This Mac',
  processes: 'Mac Processes',
  connections: 'Connections on this Mac',
}

export const SEARCH_GROUP_LIMIT = 8
export const OWNED_DEVICE_SEARCH_ID = 'owned-device'

export interface SearchHit {
  tab: SearchTab
  id: string
  title: string
  detail: string
  text: string
  lat: number | null
  lon: number | null
}

export interface SearchGroup {
  tab: SearchTab
  total: number
  hits: SearchHit[]
}

export function searchNeedle(query: string): string {
  return query.trim().toLowerCase()
}

export function hitMatches(hit: Pick<SearchHit, 'text'>, query: string): boolean {
  const needle = searchNeedle(query)
  if (!needle) return false
  return hit.text.toLowerCase().includes(needle)
}

export function hitRank(hit: Pick<SearchHit, 'title'>, query: string): number {
  const needle = searchNeedle(query)
  if (!needle) return 2
  const title = hit.title.toLowerCase()
  if (title.startsWith(needle)) return 0
  if (title.includes(needle)) return 1
  return 2
}

export function groupSearchHits(
  hits: readonly SearchHit[],
  query: string,
  tabs: readonly SearchTab[] = SEARCH_TABS,
  limit = SEARCH_GROUP_LIMIT,
): SearchGroup[] {
  if (!searchNeedle(query)) return []
  const best = new Map<string, SearchHit>()
  for (const hit of hits) {
    if (!hitMatches(hit, query)) continue
    const key = `${hit.tab}\n${hit.id}`
    const current = best.get(key)
    if (!current || preferHit(hit, current, query)) best.set(key, hit)
  }
  const byTab = new Map<SearchTab, SearchHit[]>()
  for (const hit of best.values()) {
    const list = byTab.get(hit.tab) ?? []
    list.push(hit)
    byTab.set(hit.tab, list)
  }
  return tabs.flatMap((tab) => {
    const list = byTab.get(tab)
    if (!list || list.length === 0) return []
    const ranked = [...list].sort((left, right) => (
      hitRank(left, query) - hitRank(right, query)
      || left.title.localeCompare(right.title)
      || left.id.localeCompare(right.id)
    ))
    return [{ tab, total: ranked.length, hits: ranked.slice(0, limit) }]
  })
}

export function groupLabel(tab: SearchTab, shown: number, total: number): string {
  const name = SEARCH_TAB_LABEL[tab]
  if (total > shown) return `${name} · ${shown} of ${total}`
  return `${name} · ${total}`
}

function preferHit(next: SearchHit, current: SearchHit, query: string): boolean {
  const rank = hitRank(next, query) - hitRank(current, query)
  if (rank !== 0) return rank < 0
  return next.title.localeCompare(current.title) < 0
}

export function encodedSearchId(prefix: string, value: string): string {
  return `${prefix}:${encodeURIComponent(value)}`
}

export function openRowId(row: { hidden: boolean; ssid: string; bssids: readonly string[] }): string {
  if (row.hidden) return row.bssids[0] ?? `ssid:${row.ssid}`
  return `ssid:${row.ssid}`
}

export function siteSearchId(siteId: string, part?: string): string {
  const base = `site:${encodeURIComponent(siteId)}`
  return part ? `${base}:${encodeURIComponent(part)}` : base
}

export function parseSiteSearchId(id: string): { siteId: string; part: string | null } | null {
  if (!id.startsWith('site:')) return null
  const rest = id.slice('site:'.length)
  const split = rest.indexOf(':')
  try {
    if (split < 0) return { siteId: decodeURIComponent(rest), part: null }
    return {
      siteId: decodeURIComponent(rest.slice(0, split)),
      part: decodeURIComponent(rest.slice(split + 1)),
    }
  } catch {
    return null
  }
}

export function claimSearchId(siteId: string, bssid: string | null, ssid: string): string {
  return siteSearchId(siteId, bssid ? `bssid:${bssid}` : `ssid:${ssid}`)
}

export function eventSearchId(siteId: string, kind: string, bssid: string, episode: string): string {
  return siteSearchId(siteId, `event:${kind}:${bssid}:${episode}`)
}

export function changeOpenSearchId(name: string, security: string): string {
  return encodedSearchId('change-open', `${name}\n${security}`)
}

export function changeRiskSearchId(kind: string | null, id: string | null, name: string): string {
  return encodedSearchId('change-risk', `${kind ?? ''}\n${id ?? ''}\n${name}`)
}

export function changeRadioSearchId(kind: string, id: string): string {
  return encodedSearchId('change-radio', `${kind}\n${id}`)
}

export function changeWalkSearchId(site: string, dueAt: string): string {
  return encodedSearchId('change-walk', `${site}\n${dueAt}`)
}

export function changeFindingSearchId(site: string, label: string): string {
  return encodedSearchId('change-finding', `${site}\n${label}`)
}

export function changeEventSearchId(site: string, label: string, at: string): string {
  return encodedSearchId('change-event', `${site}\n${label}\n${at}`)
}

export function changeOwnedSearchId(text: string, index: number): string {
  return encodedSearchId('change-owned', `${index}\n${text}`)
}

export function hostSearchId(ip: string): string {
  return encodedSearchId('host', ip)
}

export function ownedChangeSearchId(kind: string, ip: string, name: string | null): string {
  return encodedSearchId('owned-change', `${kind}\n${ip}\n${name ?? ''}`)
}

export function processSearchId(path: string): string {
  return encodedSearchId('process', path)
}

export function liveProcessSearchId(pid: number): string {
  return `live:${pid}`
}

export function connectionSearchId(processName: string, protocol: string, listen: boolean, host: string, port: number | null): string {
  return encodedSearchId('conn', [processName, protocol, listen ? 'listen' : 'remote', host, port ?? ''].join('\n'))
}

export function socketSearchId(key: string): string {
  return encodedSearchId('socket', key)
}

export function findingSearchId(id: string): string {
  return encodedSearchId('finding', id)
}

export function hostCheckSearchId(id: string): string {
  return `check:${id}`
}

export function securitySearchId(id: string): string {
  return `security:${id}`
}
