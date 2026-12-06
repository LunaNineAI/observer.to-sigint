import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "PCI DSS 11.2.1 wireless scanning",
  description:
    "How Observer.to produces quarterly rogue access point evidence: a methodology, results with dates, and the alert configuration PCI DSS 11.2.1 testing looks for.",
};

export default function PciPage() {
  return (
    <main>
      <p className="note">
        <a className="brand" href="/">
          <img src="/brand/mark.png" alt="" width={28} height={28} />
          Observer.to
        </a>
      </p>
      <header>
        <div>
          <p className="eyebrow">PCI DSS 11.2.1</p>
          <h1>Wireless scanning for a place you are responsible for</h1>
        </div>
      </header>
      <p className="lede">
        Requirement 11.2.1 asks for a method that detects unauthorized wireless access points at least once every three months, an inventory of the access points you authorize, and alerts when one is found. A site that does not offer Wi-Fi still has the duty: a radio that appears there is unauthorized. The product page for this check is <a href="/compliance">quarterly rogue access point evidence</a>. The house product is on the <a href="/">homepage</a>.
      </p>
      <section>
        <h2>What the evidence pack contains</h2>
        <ul>
          <li>Methodology. A passive beacon survey inside the site boundary you saved. The claim list is the authorized inventory. The diff is the detection method. The pack states the walk window.</li>
          <li>Results with dates. Each radio the walk heard, with SSID, BSSID, channel, security, first seen, and last seen, and whether it is on the claim list.</li>
          <li>Alert configuration. Which findings notify, where they are sent, and the daily cap.</li>
          <li>Findings. Unlisted radios, open networks, a claimed name on a different radio, and channel moves, with dispositions if you recorded them.</li>
        </ul>
      </section>
      <section>
        <h2>What the Mac can and cannot see</h2>
        <p>
          The built-in radio records beacons it can hear while the sensor is at the site. The pack says that in the methodology. It does not describe monitor mode, radios that are not beaconing, or deauthentication frames. That limit is part of the evidence, so an assessor is not left to guess.
        </p>
      </section>
      <section>
        <h2>A walk you can open</h2>
        <p>
          The Harbor Annex demo hears the claimed name on channel 36 and the same name on another radio on channel 6. <a href="/app?demo=1">Open the demo</a>. Nothing there is saved.
        </p>
      </section>
      <p className="note">
        The PDF is evidence for your own assessment. It is not an attestation. <a href="/rogue-access-points">Detect rogue access points legally</a>.
        {" · "}
        <a href="/compliance">Quarterly evidence</a>
        {" · "}
        <a href="/">Home defense</a>
        {" · "}
        <a href="/source">Source</a>
      </p>
    </main>
  );
}
