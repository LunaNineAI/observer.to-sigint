import type { Metadata } from "next";
import { sourceHref } from "../../lib/source";

const macDownloadHref = "/release/Observer.to.dmg";
const linuxAmd64Href = "/release/Observer.to_amd64.deb";
const linuxArm64Href = "/release/Observer.to_arm64.deb";

export const metadata: Metadata = {
  title: "Quarterly rogue access point evidence",
  description:
    "Quarterly rogue access point evidence for a place you are responsible for. Observer.to walks the site, diffs the radios it hears against your inventory, and alerts you. PCI DSS 11.2.1 wireless scanning, including sites that do not run their own Wi-Fi.",
};

const steps = [
  "Download the Mac app or the Linux app and sign in with a magic link and an authenticator code. The app records public Wi-Fi beacons, public Bluetooth advertisements, and its own position.",
  "Name the place you are responsible for and list the access points you expect to find there.",
  "Walk the site. Observer.to diffs what it hears against that list.",
  "Review the map, then download the quarterly evidence pack or send a finding to the channel your team already watches.",
];

export default function CompliancePage() {
  return (
    <main>
      <header>
        <div>
          <a className="brand lockup" href="/">
            <img src="/brand/lockup.png" alt="Observer.to" width={180} height={180} />
          </a>
          <p className="eyebrow">Quarterly rogue access point evidence</p>
          <h1>Know if someone planted an access point in your office.</h1>
        </div>
        <div className="header-actions">
          <a className="button" href="/app">Sign in</a>
          <a className="button" href="/app?demo=1">Try demo</a>
          <a className="button" href={macDownloadHref}>Download for Mac</a>
          <a className="button" href={linuxAmd64Href}>Download for Linux (amd64)</a>
          <a className="button" href={linuxArm64Href}>Download for Linux (arm64)</a>
          <a className="button" href={sourceHref}>Source on GitHub</a>
        </div>
      </header>

      <p className="lede">
        PCI DSS 11.2.1 asks for quarterly detection of unauthorized wireless access points, with evidence and alerting. That duty applies even when the site does not run its own Wi-Fi: an access point that should not be there is still unauthorized. Observer.to is the walk, the inventory, the diff, and the alert for a place you are responsible for.
      </p>

      <section className="sample" id="sample" aria-labelledby="sample-heading">
        <h2 id="sample-heading">Harbor Annex, on a channel it should not use</h2>
        <p>
          The claimed Harbor Annex radio is on channel 36. The walk hears the same name on a different BSSID, on channel 6. Nothing in the demo is saved, and drives and deletion are off.
        </p>
        <figure>
          <a href="/app?demo=1">
            <img
              src="/demo/harbor-map.jpg"
              width={1024}
              height={559}
              alt="Observer.to demo on the Map tab, showing the Harbor Annex walk on a street map with Harbor Guest, the lobby beacon, Annex IoT, Harbor Annex, the serving tower, and this device."
            />
          </a>
          <figcaption>Harbor Annex on the Map tab. The claimed name is also heard from another radio.</figcaption>
        </figure>
        <p><a href="/app?demo=1">Open the demo</a></p>
      </section>

      <section id="how-it-works" aria-labelledby="how-heading">
        <h2 id="how-heading">How a quarterly scan works</h2>
        <ol className="steps">
          {steps.map((step, index) => (
            <li key={step}>
              <span className="step-index">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <p className="note">
          <a href="/">Home defense</a>
          {" · "}
          <a href="/pci-dss-11-2-1">PCI DSS 11.2.1 wireless scanning</a>
          {" · "}
          <a href="/rogue-access-points">Detect rogue access points legally</a>
        </p>
      </section>

      <section id="review" aria-labelledby="review-heading">
        <h2 id="review-heading">What you can review</h2>
        <ul>
          <li>A map of the walk, the radios in range, and open networks.</li>
          <li>The diff against the access points you claimed for that site: new names, a name on an unclaimed radio, a channel move, and an open network that appears.</li>
          <li>An evidence pack with the methodology, results with dates, and the alert configuration an assessor asks to see.</li>
          <li>Enrichment that ties an observed name to public support pages, vendor advisories, CVE and NVD records, and CISA KEV. It prepares vendor-supported remediation guidance and does not download exploit code.</li>
        </ul>
      </section>

      <section className="price" aria-label="Plans">
        <article id="download">
          <h2>Free</h2>
          <p>The Mac app and the Linux app, sign-in, drives, the map, the log, sites, and the on-screen Changes review.</p>
          <a className="button" href={macDownloadHref}>Download for Mac</a>
          <a className="button" href={linuxAmd64Href}>Download for Linux (amd64)</a>
          <a className="button" href={linuxArm64Href}>Download for Linux (arm64)</a>
        </article>
        <article id="subscribe">
          <h2>Pro, $35 per month</h2>
          <p>The PCI evidence PDF, the Markdown site report, weekly and critical email, questions about your own records, Slack, Teams, PagerDuty, a signed webhook, and a read API. Shared sites, owner, operator, and viewer roles, and client workspaces. Three viewers are included. Each extra viewer is $10 per month. Each operator is $25 per month. The owner can operate without an operator seat.</p>
          <a className="button" href="/app">Subscribe</a>
        </article>
      </section>

      <section id="limits" aria-labelledby="limits-heading">
        <h2 id="limits-heading">What it will not do</h2>
        <ul>
          <li>It records public beacons from the built-in Mac radio. It does not capture packets.</li>
          <li>macOS randomizes Bluetooth addresses. A Bluetooth result is presence, not a stable device identity.</li>
          <li>It does not intercept protected Wi-Fi, active Bluetooth connections, or cellular calls and messages, and it does not capture subscriber identities such as IMSI or TMSI.</li>
          <li>It does not transmit, jam, or spoof.</li>
          <li>It does not track a person from a hardware address.</li>
          <li>Search and questions stay inside the workspace you are signed into.</li>
          <li>Sign in with your email. The first time, you accept the Terms of Service and the Privacy Policy and confirm you are 18 or older.</li>
          <li>Observer.to works with organizations and individuals who already take security seriously.</li>
          <li>There is no Windows app. We choose not to support Windows because of its inherent security flaws. The scanner is the Mac app and the Linux app. An Android phone can still scan.</li>
        </ul>
      </section>
      <p className="note">
        <a href="/">Home defense</a>
        {" · "}
        <a href="/about">About</a>
        {" · "}
        <a href="/source">Source</a>
        {" · "}
        <a href="/terms">Terms of Service</a>
        {" · "}
        <a href="/privacy">Privacy Policy</a>
      </p>
    </main>
  );
}
