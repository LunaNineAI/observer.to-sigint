import assert from 'node:assert/strict'
import { siteAddressGap, type SiteAddressInput } from '../../src/views/SiteAddressFields.tsx'

const filled = (postal: string, kind: SiteAddressInput['kind'] = 'house'): SiteAddressInput => ({
  kind,
  city: 'Englewood',
  region: 'CO',
  postal,
})

assert.equal(siteAddressGap(filled('801113')), 'Enter a 5-digit ZIP')
assert.equal(siteAddressGap(filled('8011')), 'Enter a 5-digit ZIP')
assert.equal(siteAddressGap(filled('80111')), null)
assert.equal(siteAddressGap(filled('80113')), null)
assert.equal(siteAddressGap(filled('80113-1234')), null)
assert.equal(siteAddressGap(filled('')), 'Enter the ZIP')
assert.equal(siteAddressGap(filled('   ')), 'Enter the ZIP')
assert.equal(siteAddressGap({ kind: '', city: 'Englewood', region: 'CO', postal: '801113' }), 'Say whether this is a house, a business, or an apartment')
assert.equal(siteAddressGap({ kind: 'house', city: '', region: 'CO', postal: '801113' }), 'Enter the city')
assert.equal(siteAddressGap({ kind: 'house', city: '=Englewood', region: 'CO', postal: '80113' }), 'Enter the city')
assert.equal(siteAddressGap({ kind: 'business', city: 'Englewood', region: '', postal: '801113' }), 'Choose a state')
assert.equal(siteAddressGap(filled('80113', 'apartment')), null)

console.log('site address gap checks passed')
