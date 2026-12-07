import type { Metadata } from "next";
import Link from "next/link";
import type React from "react";
import { SITE_NAME } from "./site";

/**
 * The 404 page. The root layout's metadata is the home page's (its title, canonical, Open Graph and an
 * `index, follow` robots tag), and a 404 inherits it, so it overrides those here: its own title, no
 * canonical, no robots tag of its own. Next adds the one `noindex` robots meta to every 404 itself, and a
 * second robots tag from this file would make two.
 */
export const metadata: Metadata = {
  title: `Page not found — ${SITE_NAME}`,
  description: null,
  alternates: { canonical: null },
  robots: null,
  openGraph: null,
  twitter: null,
};

export default function NotFound(): React.ReactElement {
  return (
    <main style={{ maxWidth: "40rem", margin: "0 auto", padding: "4rem 1.25rem" }}>
      <h1>Page not found</h1>
      <p>
        There is no page at this address. Go to the <Link href="/">debugsy home page</Link>, the{" "}
        <Link href="/blog">blog</Link> or the <Link href="/use-cases">use cases</Link>.
      </p>
    </main>
  );
}
