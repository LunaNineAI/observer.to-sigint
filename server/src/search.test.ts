import assert from 'node:assert/strict'
import {
  groupLabel,
  groupSearchHits,
  hitRank,
  parseSiteSearchId,
  siteSearchId,
  type SearchHit,
} from '../../shared/search.js'

function hit(partial: Pick<SearchHit, 'tab' | 'id' | 'title'> & Partial<SearchHit>): SearchHit {
  const detail = partial.detail ?? ''
  return {
    tab: partial.tab,
    id: partial.id,
    title: partial.title,
    detail,
    text: partial.text ?? `${partial.title} ${detail}`,
    lat: partial.lat ?? null,
    lon: partial.lon ?? null,
  }
}

const harbor: SearchHit[] = [
  hit({ tab: 'log', id: 'detail', title: 'Other radio', detail: 'notes', text: 'Other radio harbor guest' }),
  hit({ tab: 'log', id: 'contains', title: 'The Harbor Annex', detail: 'wpa2' }),
  hit({ tab: 'log', id: 'prefix', title: 'Harbor Annex', detail: 'wpa2' }),
  hit({ tab: 'open', id: 'guest', title: 'Harbor Guest', detail: 'open' }),
  hit({ tab: 'map', id: 'cafe', title: 'Cafe', detail: 'wpa2' }),
  hit({ tab: 'log', id: 'prefix', title: 'Harbor Annex duplicate', detail: 'ignored' }),
  hit({ tab: 'log', id: 'bssid', title: 'Annex', detail: 'Wi-Fi', text: 'Annex Wi-Fi 02:4a:10:20:30:01' }),
]

assert.deepEqual(groupSearchHits(harbor, '   '), [])
assert.deepEqual(groupSearchHits(harbor, ''), [])

const groups = groupSearchHits(harbor, '  Harbor ')
assert.deepEqual(groups.map((group) => group.tab), ['open', 'log'])
assert.deepEqual(groups[0]?.hits.map((item) => item.id), ['guest'])
assert.deepEqual(groups[1]?.hits.map((item) => item.id), ['prefix', 'contains', 'detail'])
assert.equal(hitRank(harbor[2]!, 'harbor'), 0)
assert.equal(hitRank(harbor[1]!, 'harbor'), 1)
assert.equal(hitRank(harbor[0]!, 'harbor'), 2)

const bssid = groupSearchHits(harbor, '02:4a:10')
assert.deepEqual(bssid[0]?.hits.map((item) => item.id), ['bssid'])

const many = Array.from({ length: 10 }, (_, index) => hit({
  tab: 'log',
  id: `row-${index}`,
  title: `Harbor ${String(index).padStart(2, '0')}`,
}))
const capped = groupSearchHits(many, 'harbor')
assert.equal(capped[0]?.total, 10)
assert.equal(capped[0]?.hits.length, 8)
assert.equal(groupLabel('log', 8, 10), 'Log · 8 of 10')
assert.equal(groupLabel('open', 1, 1), 'Open · 1')
assert.deepEqual(capped[0]?.hits.map((item) => item.id), many.slice(0, 8).map((item) => item.id))

const ordered = groupSearchHits([
  hit({ tab: 'changes', id: 'later', title: 'Harbor review' }),
  hit({ tab: 'range', id: 'first', title: 'Harbor Annex' }),
], 'harbor', ['changes', 'range'])
assert.deepEqual(ordered.map((group) => group.tab), ['changes', 'range'])

const siteId = siteSearchId('demo-harbor-annex', 'bssid:02:4a:10:20:30:01')
assert.deepEqual(parseSiteSearchId(siteId), {
  siteId: 'demo-harbor-annex',
  part: 'bssid:02:4a:10:20:30:01',
})
assert.deepEqual(parseSiteSearchId(siteSearchId('demo-harbor-annex')), {
  siteId: 'demo-harbor-annex',
  part: null,
})
assert.equal(parseSiteSearchId('range:ap'), null)

console.log('search checks passed')
