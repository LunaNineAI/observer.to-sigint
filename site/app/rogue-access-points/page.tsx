import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Detect rogue access points legally",
  description:
    "How to detect a rogue access point legally: survey a place you are responsible for, keep an authorized inventory, and alert when a radio is not on that list.",
};

export default function RoguePage() {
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
          <p className="eyebrow">A place you are responsible for</p>
          <h1>Detect rogue access points legally</h1>
        </div>
      </header>
      <p className="lede">
        You can survey wireless presence at a place you are responsible for. You record public beacons, compare them with the access points you authorized, and keep the dates. You do not survey a network you do not have authority to survey, you do not join it, and you do not record anyone else's traffic. The product page for this check is <a href="/compliance">quarterly rogue access point evidence</a>. The house product is on the <a href="/">homepage</a>.
      </p>
      <section>
        <h2>The check</h2>
        <ul>
          <li>Name the site and draw the boundary you are allowed to walk.</li>
          <li>List the SSIDs and BSSIDs you expect. That list is the authorized inventory.</li>
          <li>Walk with the Mac app. A new SSID, a claimed name on a different radio, a channel move, or an open network inside the boundary is a finding.</li>
          <li>Keep the evidence pack. For a card environment, repeat it at least quarterly. <a href="/pci-dss-11-2-1">PCI DSS 11.2.1 wireless scanning</a> is that pack.</li>
        </ul>
      </section>
      <section>
        <h2>What "legally" means here</h2>
        <p>
          Observer.to is for a place you are responsible for. The Terms of Service forbid intercepting communications that are not yours, transmitting, jamming, spoofing, and tracking a person from a hardware address. Public beacons do not prove who owns a device. The tool records what the radio heard, when, and where the sensor was.
        </p>
      </section>
      <p className="note">
        <a href="/compliance">Quarterly evidence</a>
        {" · "}
        <a href="/">Home defense</a>
        {" · "}
        <a href="/source">Source</a>
        {" · "}
        <a href="/app?demo=1">See the Harbor Annex walk</a>
        {" · "}
        <a href="/terms">Terms of Service</a>
      </p>
    </main>
  );
}
