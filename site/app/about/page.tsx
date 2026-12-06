import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About Observer.to",
  description:
    "Observer.to is for a household, and for a local shop or office that household is responsible for. There is no Windows app.",
};

export default function AboutPage() {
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
          <p className="eyebrow">Who we work with</p>
          <h1>A household, and a place that household looks after</h1>
        </div>
      </header>
      <p className="lede">
        Observer.to is for a household that already takes security seriously, and for a local shop or office that same person is responsible for. The house is the homepage. Quarterly rogue access point evidence, including PCI DSS 11.2.1, is a separate page.
      </p>
      <section>
        <h2>The house</h2>
        <p>
          At a place you are responsible for, the Mac app records public wireless signals, reads motion, tightens the settings on this Mac, and logs scans of decoy ports on a network you own. <a href="/">Home defense</a>.
        </p>
      </section>
      <section>
        <h2>A shop or office</h2>
        <p>
          The same walk is the quarterly check for a place you are responsible for, including a site that takes cards and a site that does not run its own Wi-Fi. <a href="/compliance">Quarterly rogue access point evidence</a>.
        </p>
      </section>
      <section>
        <h2>Windows</h2>
        <p>
          There is no Windows app. We choose not to support Windows because of its inherent security flaws. The scanner is the Mac app and the Linux app. An Android phone can still scan. The Mac checklist stays on the Mac.
        </p>
      </section>
      <p className="note">
        <a href="/">Home</a>
        {" · "}
        <a href="/compliance">Quarterly evidence</a>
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
