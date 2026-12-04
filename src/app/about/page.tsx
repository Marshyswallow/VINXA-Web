import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "About & Credits — VINXA Web",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default function AboutPage() {
  return (
    <main className="page share-page">
      <div className="header">
        <div className="header-text">
          <h1 className="title">VINXA Web — Live Meeting Notes</h1>
          <p className="subtitle">About &amp; Attribution</p>
        </div>
        <div className="header-nav">
          <Link href="/" className="btn ghost">
            Back to app
          </Link>
        </div>
      </div>

      <article className="card meeting-card">
        <section className="block">
          <h3>Attribution</h3>
          <p>
            <strong>Original project by Carles Melgarejo Vila</strong>
          </p>
          <p className="muted-note">
            Copyright &copy; 2026 Carles Melgarejo Vila. Licensed under a
            noncommercial software license based on PolyForm Noncommercial
            1.0.0. This is a modified derivative work adding live meeting notes
            capabilities and is not an official version maintained or endorsed by
            the original author.
          </p>
        </section>

        <section className="block">
          <h3>Live Meeting Notes Extensions</h3>
          <ul className="list">
            <li>
              Real-time microphone and browser-tab audio streaming via
              AssemblyAI v3 WebSockets with short-lived server-minted tokens.
            </li>
            <li>
              Two-stream speaker labelling (&ldquo;You&rdquo; /
              &ldquo;Them&rdquo;) synchronized to a shared browser clock.
            </li>
            <li>
              Incremental persistence, timestamped transcripts, and Markdown
              export.
            </li>
            <li>
              Automatic summary, decisions, and action items generated on stop.
            </li>
            <li>
              Read-only shareable links (<code>/share/[token]</code>) with
              revocation and <code>noindex</code> protection.
            </li>
            <li>
              Optional passwordless demo/guest mode with rate limiting,
              duration caps, and automatic cleanup.
            </li>
          </ul>
        </section>
      </article>
    </main>
  );
}
