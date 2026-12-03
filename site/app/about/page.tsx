import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About Observer.to",
  description:
    "Observer.to works with organizations and individuals who already take security seriously. There is no Windows app.",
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
          <h1>Security-aware organizations and individuals</h1>
        </div>
      </header>
      <p className="lede">
        Observer.to works with organizations and individuals who already take security seriously.
      </p>
      <section>
        <h2>Windows</h2>
        <p>
          There is no Windows app. We choose not to support Windows because of its inherent security flaws. The scanner is the Mac app. An Android phone can still scan.
        </p>
      </section>
      <p className="note">
        <a href="/">Home</a>
        {" · "}
        <a href="/terms">Terms of Service</a>
        {" · "}
        <a href="/privacy">Privacy Policy</a>
      </p>
    </main>
  );
}
