import { AccountBar, useAccount } from './AccountBar'
import { BrandMark } from './BrandMark'
import { useUnitChoice } from './unitSystem'

export function Home() {
  const account = useAccount()
  const [units, setUnits] = useUnitChoice(account)
  return (
    <main className="home">
      <header>
        <BrandMark eyebrow="Legal purple team" />
        {account && <AccountBar account={account} units={units} onUnits={setUnits} />}
      </header>
      <p className="lede">
        Observer.to records the wireless presence around a place you are responsible for. It is a purple-team observer: the same evidence for the people who defend a site and the people who test it. It records public beacons. It does not record anyone else's traffic.
      </p>
      <section>
        <h2>What goes missing</h2>
        <ul>
          <li>A floor inventory misses what a phone can actually hear. Neighboring open Wi-Fi, guest radios, and Bluetooth advertisers show up only while you walk the site.</li>
          <li>Listing those networks by joining them or capturing traffic is the wrong tool, and often unlawful. Observer.to records public beacons only.</li>
          <li>A device name does not say whether the product is still supported or listed in public advisories and CISA KEV. Enrichment ties that public research to names you observed. It does not download exploit code.</li>
          <li>Purple-team evidence goes stale. The Changes tab keeps a live log of findings and readings. The paid plan emails a weekly review of that record, and emails immediately when a site finding is critical.</li>
        </ul>
      </section>
      <section>
        <h2>What it will not do</h2>
        <ul>
          <li>It does not intercept protected Wi-Fi, active Bluetooth connections, or cellular calls and messages.</li>
          <li>It does not capture subscriber identities such as IMSI or TMSI.</li>
          <li>It does not transmit, jam, or spoof.</li>
          <li>It does not track a person from a hardware address.</li>
          <li>Search and questions stay inside the signed-in account. You cannot read another account's networks.</li>
          <li>The observer opens only after you read and accept the current Terms and Privacy Policy, and only if you are 18 or older.</li>
        </ul>
      </section>
      <section className="price">
        <article>
          <h2>Free</h2>
          <p>Sign in and use the observer: drives, range, map, open networks, log, enrichment, exports, sites, and the Changes tab.</p>
        </article>
        <article>
          <h2>$5 per month</h2>
          <p>One purple-team alert email each week, the same review shown on the Changes tab, plus an immediate email when a site finding is critical. Open networks, high-risk public research, site findings, site events, and what is new since the last review. Questions use this account's own records. The Android app and the Mac app notify the uploading device when a scan opens an evil twin, and when a new Bluetooth advertiser is heard at the site.</p>
        </article>
      </section>
      <section>
        <h2>Your observer</h2>
        <p><a href="/app">Open the observer</a></p>
      </section>
    </main>
  )
}
