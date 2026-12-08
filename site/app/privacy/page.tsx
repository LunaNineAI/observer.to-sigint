import { readFileSync } from "node:fs";
import path from "node:path";
import { BrandMark } from "../Brand";

export default function PrivacyPage() {
  const text = readFileSync(path.join(process.cwd(), "..", "legal", "privacy.md"), "utf8");
  return (
    <main>
      <p className="note">
        <a className="brand" href="/">
          <BrandMark />
          Observer.to
        </a>
        {" · "}
        <a href="/about">About</a>
        {" · "}
        <a href="/source">Source</a>
        {" · "}
        <a href="/terms">Terms of Service</a>
      </p>
      <article className="legal-copy">{text}</article>
    </main>
  );
}
