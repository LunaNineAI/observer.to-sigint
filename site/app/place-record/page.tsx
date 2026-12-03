import type { Metadata } from "next";
import { SAMPLE_RECORD } from "./sample";

export const metadata: Metadata = {
  title: "Place record",
  description:
    "A sample one-page place record from the Harbor Annex demo. Observer.to writes this page from a place the account is responsible for.",
};

export default function PlaceRecordPage() {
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
          <h1>The place record</h1>
        </div>
      </header>
      <p className="lede">
        This is a sample page from the Harbor Annex demo. Observer.to writes the same page from a place the account is responsible for. The defense offer is this page: what is still open, what was closed, what the catalog can say about cryptography, and what needs a yes.
      </p>
      <pre className="record-sheet">{SAMPLE_RECORD}</pre>
      <p className="note">
        The sample is not a saved account. Hours in a real record come from the finding and the disposition. <a href="/app?demo=1">Open the demo</a>
      </p>
    </main>
  );
}
