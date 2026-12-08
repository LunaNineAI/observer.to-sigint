import { readFileSync } from "node:fs";
import path from "node:path";
import { BrandMark } from "../Brand";

export default function TermsPage() {
  const text = readFileSync(path.join(process.cwd(), "..", "legal", "terms.md"), "utf8");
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
        <a href="/privacy">Privacy Policy</a>
      </p>
      <article className="legal-copy">{text}</article>
    </main>
  );
}
