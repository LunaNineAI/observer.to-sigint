import type { Metadata } from "next";
import { licenseHref, readmeHref, sourceHref } from "../../lib/source";

export const metadata: Metadata = {
  title: "Source",
  description:
    "Observer.to is open source under the Apache License 2.0. The Mac app, the Android app, the observer, the API, and the public site are in the public repository.",
};

export default function SourcePage() {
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
          <p className="eyebrow">Open source</p>
          <h1>The software is public</h1>
        </div>
      </header>
      <p className="lede">
        Observer.to is open source under the Apache License 2.0. The source is{" "}
        <a href={sourceHref}>LunaNineAI/observer.to-sigint</a>.
      </p>
      <section>
        <h2>What the repository contains</h2>
        <p>
          The checkout is the Mac app, the Linux app, the optional Android app, the signed-in observer, the API, and this public site. The Mac app and the Linux app are the scanners. They record public Wi-Fi beacons, public Bluetooth advertisements, and this computer's position.
        </p>
      </section>
      <section>
        <h2>Build it</h2>
        <p>
          You need Node.js 20 or newer, Docker, and OpenSSL. Install, configure, and run are in the <a href={readmeHref}>README</a>.
        </p>
        <p>
          An account on observer.to and the Mac download are on the <a href="/">homepage</a>. Building from this repository is separate from that account.
        </p>
      </section>
      <section>
        <h2>License</h2>
        <p>
          The <a href={licenseHref}>Apache License 2.0</a> is the license for this repository. Copyright 2026 LunaNineAI.
        </p>
      </section>
      <p className="note">
        <a href="/">Home</a>
        {" · "}
        <a href="/about">About</a>
        {" · "}
        <a href="/terms">Terms of Service</a>
        {" · "}
        <a href="/privacy">Privacy Policy</a>
      </p>
    </main>
  );
}
