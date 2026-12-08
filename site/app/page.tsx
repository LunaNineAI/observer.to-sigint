import type { Metadata } from "next";
import Link from "next/link";
import { sourceHref } from "../lib/source";
import { BrandMark } from "./Brand";

const assessmentHref = "https://tidycal.com/team/observer/virtual-home-security-assessment";
const macDownloadHref = "/release/Observer.to.dmg";
const linuxAmd64Href = "/release/Observer.to_amd64.deb";
const linuxArm64Href = "/release/Observer.to_arm64.deb";

export const metadata: Metadata = {
  title: "Observer.to",
  description:
    "Home defense for a place you are responsible for. Observer.to records public wireless signals, reads Wi-Fi motion, tightens this Mac, and logs scans of decoy ports on a network you own.",
};

const valueProps = [
  {
    title: "Signals at the place",
    copy: "Record public Wi-Fi beacons, Bluetooth advertisements, and this device’s GPS. Compare what the radio hears with the access points you expect.",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 12a8 8 0 0 1 16 0M7 12a5 5 0 0 1 10 0M10 12a2 2 0 0 1 4 0" />
      </svg>
    ),
  },
  {
    title: "Motion and decoys",
    copy: "Read motion from repeated signal strength or a node you allow. Log scans of decoy ports on a network you own.",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 12h4l2-5 4 10 2-5h6" />
      </svg>
    ),
  },
  {
    title: "This Mac",
    copy: "Apply the security checklist on the Mac where Observer is installed. The report stays on that Mac.",
    icon: (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8" />
      </svg>
    ),
  },
];

const steps = [
  "Download the Mac or Linux app, then sign in with a magic link and an authenticator code.",
  "Name the place you are responsible for and list the access points you expect there.",
  "Walk it. Observer records public beacons, advertisements, and its own GPS, then compares them with that list.",
  "On a network you own, turn on the decoy watch. On a Mac, apply the security checklist.",
  "Review the log. A serious decoy scan can notify this Mac while the app is open.",
];

const plans = [
  {
    name: "Free",
    price: "Free",
    interval: "The Mac and Linux apps",
    features: [
      "Signal walks, map, log, and sites",
      "Motion from the built-in radio",
      "Security checklist on a Mac",
      "Decoy log and local notice",
    ],
  },
  {
    name: "Pro",
    price: "$35",
    interval: "per month",
    features: [
      "Weekly and critical email",
      "Questions about your own records",
      "Slack, Teams, PagerDuty, webhook, and read API",
      "PCI evidence PDF, Markdown report, and shared roles",
    ],
  },
];

const boundaries = [
  {
    area: "Signals",
    does: "Records public Wi-Fi beacons, public Bluetooth advertisements, and its own GPS.",
    doesNot: "Does not capture packets, join another network, transmit, jam, spoof, or follow a person from a hardware address.",
  },
  {
    area: "Bluetooth",
    does: "Reports presence and signal strength.",
    doesNot: "Does not treat a rotating address as a stable identity.",
  },
  {
    area: "Motion",
    does: "Labels approach, recession, or travel. Room presence needs a node you allow.",
    doesNot: "Does not name a person. Confidence stays at medium or below.",
  },
  {
    area: "Decoy ports",
    does: "Runs only on a claimed network you own.",
    doesNot: "Does not investigate a person or clean the machine.",
  },
  {
    area: "This Mac",
    does: "Applies the listed security switches and leaves stricter settings alone.",
    doesNot: "Does not change FileVault or System Integrity Protection. The report is not uploaded.",
  },
  {
    area: "Account",
    does: "Keeps search and questions inside the signed-in workspace.",
    doesNot: "Does not capture cellular subscriber identity or traffic. There is no Windows app.",
  },
];

export default function Page() {
  return (
    <main className="landing">
      <header className="hero">
        <div className="hero-heading">
          <Link className="brand hero-mark" href="/" aria-label="Observer.to">
            <BrandMark size={96} />
          </Link>
          <h1>Your security posture at home may be weaker than you think.</h1>
        </div>
        <p className="hero-sub">
          Total Security means Physical + Cybersec + Opsec. We diagnose what’s missing and give actionable next steps for you to get peace of mind.
        </p>
        <div className="hero-actions">
          <a
            className="button"
            href={assessmentHref}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Book a virtual home security assessment (opens tidycal.com in a new tab)"
          >
            Book your evaluation + next steps now!
          </a>
          <a className="button ghost" href="#about-observer">
            Download Observer for your machine
          </a>
        </div>
      </header>

      <section className="landing-section about-observer" id="about-observer" aria-labelledby="about-heading">
        <h2 id="about-heading">About Observer.to</h2>
        <div className="about-copy">
          <p>
            Observer.to is a Mac app for a household, and for a local shop or office that household looks after.
          </p>
          <p>
            At a place you are responsible for, it records public wireless signals, reads motion, tightens the settings on this Mac, and logs scans of decoy ports on a network you own.
          </p>
          <p>
            A serious scan of those decoys is filed and can notify this Mac. Once a node you allow is in a room, movement there outside the hours you saved can notify this Mac too. The notice and the log are what you take to someone who can help.
          </p>
        </div>
        <ul className="download-links" role="list" aria-label="Downloads">
          <li><a className="button ghost" href={macDownloadHref}>Download for Mac</a></li>
          <li><a className="button ghost" href={linuxAmd64Href}>Download for Linux (amd64)</a></li>
          <li><a className="button ghost" href={linuxArm64Href}>Download for Linux (arm64)</a></li>
        </ul>
      </section>

      <section className="landing-section" aria-labelledby="value-heading">
        <h2 id="value-heading">What you get</h2>
        <div className="value-grid">
          {valueProps.map((item) => (
            <article className="value-card" key={item.title}>
              {item.icon}
              <h3>{item.title}</h3>
              <p>{item.copy}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="landing-section" aria-labelledby="steps-heading">
        <h2 id="steps-heading">How you use it</h2>
        <ol className="steps">
          {steps.map((step, index) => (
            <li key={step}>
              <span className="step-index">{index + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="landing-section" aria-labelledby="plans-heading">
        <h2 id="plans-heading">Plans</h2>
        <div className="plan-grid">
          {plans.map((plan, index) => (
            <article className={index === 0 ? "plan-card" : "plan-card banded"} key={plan.name}>
              <span className="plan-chip">{plan.name}</span>
              <h3>{plan.name}</h3>
              <p className="plan-price">{plan.price}</p>
              <p className="plan-interval">{plan.interval}</p>
              <ul className="plan-features">
                {plan.features.map((feature) => <li key={feature}>{feature}</li>)}
              </ul>
            </article>
          ))}
        </div>
        <p className="section-note">
          Pro includes three viewers. Each extra viewer is $10 per month. Each operator is $25 per month. The owner can operate without an operator seat.
        </p>
      </section>

      <section className="landing-section" aria-labelledby="boundaries-heading">
        <h2 id="boundaries-heading">What it does and does not do</h2>
        <div className="table-wrap">
          <table className="proof-table">
            <thead>
              <tr>
                <th scope="col">Area</th>
                <th scope="col">Observer does</th>
                <th scope="col">Observer does not</th>
              </tr>
            </thead>
            <tbody>
              {boundaries.map((row) => (
                <tr key={row.area}>
                  <th scope="row">{row.area}</th>
                  <td>{row.does}</td>
                  <td>{row.doesNot}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="footer-brand">
          <Link className="brand" href="/">
            <BrandMark />
            Observer.to
          </Link>
          <p>Home defense for a place you are responsible for.</p>
        </div>
        <div className="footer-columns">
          <div>
            <h3>Product</h3>
            <ul>
              <li><a href="/compliance">Quarterly evidence</a></li>
              <li><a href="/pci-dss-11-2-1">PCI DSS 11.2.1</a></li>
              <li><a href="/rogue-access-points">Rogue access points</a></li>
            </ul>
          </div>
          <div>
            <h3>Account</h3>
            <ul>
              <li><Link href="/app">Sign in</Link></li>
              <li><Link href="/app?demo=1">Try the demo</Link></li>
            </ul>
          </div>
          <div>
            <h3>Company</h3>
            <ul>
              <li><a href="/about">About</a></li>
              <li><a href={sourceHref}>Open-source repository</a></li>
            </ul>
          </div>
          <div>
            <h3>Legal</h3>
            <ul>
              <li><a href="/terms">Terms of Service</a></li>
              <li><a href="/privacy">Privacy Policy</a></li>
            </ul>
          </div>
        </div>
        <p className="footer-legal">Observer.to is open source under Apache 2.0. There is no Windows app. It records public wireless signals and this device’s own position.</p>
      </footer>
    </main>
  );
}
