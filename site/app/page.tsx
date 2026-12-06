import type { Metadata } from "next";
import { sourceHref } from "../lib/source";

const macDownloadHref = "/release/Observer.to.dmg";
const linuxAmd64Href = "/release/Observer.to_amd64.deb";
const linuxArm64Href = "/release/Observer.to_arm64.deb";

export const metadata: Metadata = {
  title: "Observer.to",
  description:
    "Home defense for a place you are responsible for. Observer.to records public wireless signals, reads Wi-Fi motion, tightens this Mac, and logs scans of decoy ports on a network you own.",
};

const steps = [
  "Download the Mac app or the Linux app and sign in with a magic link and an authenticator code.",
  "Name the place you are responsible for and list the access points you expect to find there.",
  "Walk it. Observer.to records public Wi-Fi beacons, public Bluetooth advertisements, and its own GPS, then diffs them against that list.",
  "On a network you own, turn on the decoy watch. On this Mac, apply the security checklist.",
  "Review the log. A serious decoy scan can notify this Mac while the app is open. Pro also emails a critical finding and a weekly review.",
];

export default function Page() {
  return (
    <main>
      <header>
        <div>
          <a className="brand lockup" href="/">
            <img src="/brand/lockup.png" alt="Observer.to" width={180} height={180} />
          </a>
          <p className="eyebrow">Home defense</p>
          <h1>Home defense with public wireless signals.</h1>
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
        Observer.to is a Mac app for a household, and for a local shop or office that household looks after. At a place you are responsible for, it records public wireless signals, reads motion, tightens the settings on this Mac, and logs scans of decoy ports on a network you own. A serious scan of those decoys is filed and can notify this Mac. Once a node you allow is in a room, movement there outside the hours you saved can notify this Mac too. The notice and the log are what you take to someone who can help.
      </p>

      <section id="signals" aria-labelledby="signals-heading">
        <h2 id="signals-heading">Signals at the place</h2>
        <p>
          The Mac app records public Wi-Fi beacons, public Bluetooth advertisements, and its own GPS. The Linux app records the same public beacons and advertisements, and a gpsd fix on this computer. It does not apply the Mac security checklist. You name the place and list the access points you expect. A walk diffs what the radio hears against that list: a new name, a claimed name on a different radio, a channel move, or an open network.
        </p>
        <p>
          It records public beacons from the built-in radio. It does not capture packets, join a network that is not yours, or follow a person from a hardware address. <a href="/app?demo=1">Open the demo</a>. The demo is a sample walk. Nothing there is saved.
        </p>
      </section>

      <section id="motion" aria-labelledby="motion-heading">
        <h2 id="motion-heading">Wi-Fi motion</h2>
        <p>Two readings, from two different sensors.</p>
        <ul>
          <li>From the built-in Mac radio, repeated signal strength can show a radio approaching, receding, or traveling. The label stays coarse.</li>
          <li>Room presence needs a node you allow. That node sends channel measurements to the Mac. You save the hours the place is normally still. Outside those hours, while the Mac app is open and the Mac is at the site, a rise from still to moving in that room sends one notice. A pet-class rise does not. The notice names the room and the time. It does not name a person, and the confidence stays at medium or below.</li>
        </ul>
        <p>The laptop alone does not watch the hallway. The room alarm needs that node. The Mac only listens.</p>
      </section>

      <section id="this-mac" aria-labelledby="mac-heading">
        <h2 id="mac-heading">This Mac</h2>
        <p>
          Apply secure settings tightens the listed switches on the Mac where Observer is installed: the application firewall, stealth mode, Gatekeeper, the screen lock, the guest account, Remote Login, and the rest of that checklist. A setting that is already stricter is left alone. Wi-Fi and Bluetooth stay on.
        </p>
        <p>
          FileVault and System Integrity Protection are shown. The button does not turn them on or off. The reading stays on the Mac. It is not uploaded.
        </p>
      </section>

      <section id="decoys" aria-labelledby="decoys-heading">
        <h2 id="decoys-heading">Decoy ports</h2>
        <p>
          On a network you own and have claimed for the site, you can turn on a decoy watch. A serious scan is filed. While the app is open, this Mac can notify you. On Pro, a critical finding is also emailed, and you get a weekly review.
        </p>
        <p>
          The notice and the log are what you hand to someone who can help. Observer.to does not investigate a person and does not clean the machine.
        </p>
      </section>

      <section id="how-it-works" aria-labelledby="how-heading">
        <h2 id="how-heading">How you use it</h2>
        <ol className="steps">
          {steps.map((step, index) => (
            <li key={step}>
              <span className="step-index">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>

      <section id="shop" aria-labelledby="shop-heading">
        <h2 id="shop-heading">A shop or office you look after</h2>
        <p>
          The same walk is the quarterly check for a shop or office you are responsible for. That duty still applies when the place does not run its own Wi-Fi: an access point that should not be there is still unauthorized.
        </p>
        <p>
          <a href="/compliance">Quarterly rogue access point evidence</a>
        </p>
        <p className="note">
          <a href="/pci-dss-11-2-1">PCI DSS 11.2.1 wireless scanning</a>
          {" · "}
          <a href="/rogue-access-points">Detect rogue access points legally</a>
        </p>
      </section>

      <section className="price" aria-label="Plans">
        <article id="download">
          <h2>Free</h2>
          <p>The Mac app and the Linux app, sign-in, drives, the map, the log, sites, and the on-screen Changes review. That covers the signal walk, motion, the security checklist on a Mac, and the decoy log. A serious decoy scan can notify this computer while the app is open.</p>
          <a className="button" href={macDownloadHref}>Download for Mac</a>
          <a className="button" href={linuxAmd64Href}>Download for Linux (amd64)</a>
          <a className="button" href={linuxArm64Href}>Download for Linux (arm64)</a>
        </article>
        <article id="subscribe">
          <h2>Pro, $35 per month</h2>
          <p>Weekly and critical email, so a serious finding reaches you when you are away from the Mac. Questions about your own records, Slack, Teams, PagerDuty, a signed webhook, and a read API. The PCI evidence PDF and the Markdown site report. Shared sites, owner, operator, and viewer roles, and client workspaces. Three viewers are included. Each extra viewer is $10 per month. Each operator is $25 per month. The owner can operate without an operator seat.</p>
          <a className="button" href="/app">Subscribe</a>
        </article>
      </section>

      <section id="limits" aria-labelledby="limits-heading">
        <h2 id="limits-heading">What it will not do</h2>
        <h3>Signals</h3>
        <ul>
          <li>It records public beacons from the built-in Mac radio. It does not capture packets.</li>
          <li>macOS randomizes Bluetooth addresses. A Bluetooth result is presence, not a stable device identity.</li>
          <li>It does not intercept protected Wi-Fi, active Bluetooth connections, or cellular calls and messages, and it does not capture subscriber identities such as IMSI or TMSI.</li>
          <li>It does not transmit, jam, or spoof.</li>
          <li>It does not track a person from a hardware address.</li>
        </ul>
        <h3>Wi-Fi motion</h3>
        <ul>
          <li>Room motion needs a node you allow. The Mac listens. It does not name a person. A pet-class rise does not alert. Confidence stays at medium or below.</li>
        </ul>
        <h3>Decoy ports</h3>
        <ul>
          <li>Decoys run only on a claimed network you own.</li>
        </ul>
        <h3>This Mac</h3>
        <ul>
          <li>The security checklist stays on this Mac. It is not uploaded. The button does not change FileVault or System Integrity Protection.</li>
        </ul>
        <h3>Account</h3>
        <ul>
          <li>Search and questions stay inside the workspace you are signed into.</li>
          <li>Sign in with your email. The first time, you accept the Terms of Service and the Privacy Policy and confirm you are 18 or older.</li>
        </ul>
        <h3>Who it is for</h3>
        <ul>
          <li>Observer.to is for a household, and for a local shop or office that household is responsible for.</li>
          <li>There is no Windows app. We choose not to support Windows because of its inherent security flaws. The scanner is the Mac app and the Linux app. An Android phone can still scan. The checklist is on the Mac. The decoy watch runs in the Mac app and the Linux app.</li>
        </ul>
      </section>
      <p className="note">
        <a href="/compliance">Quarterly evidence</a>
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
