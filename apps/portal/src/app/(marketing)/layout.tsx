import Link from "next/link";
import { Wordmark } from "@/components/Wordmark";
import { getMe } from "@/lib/auth";
import { COMPANY, DEMO_URL } from "./site";

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  return (
    <div className="lp">
      <a href="#main" className="skip-link">Skip to content</a>
      <header className="lp-header">
        <div className="lp-wrap lp-header-row">
          <Link href="/" aria-label="DialTap home" className="lp-brand"><Wordmark size={28} /></Link>
          <nav aria-label="Main" className="lp-nav">
            <Link href="/#vani">Vani</Link>
            <Link href="/#managers">For managers</Link>
            <Link href="/#setup">Setup</Link>
            <Link href="/#security">Security</Link>
          </nav>
          <div className="lp-header-actions">
            {me ? (
              <Link href="/dashboard" className="lp-btn lp-btn-quiet">Open dashboard</Link>
            ) : (
              <Link href="/login" className="lp-btn lp-btn-quiet">Sign in</Link>
            )}
            <a href={DEMO_URL} className="lp-btn lp-btn-primary" target="_blank" rel="noopener">Book a demo</a>
          </div>
        </div>
      </header>

      <main id="main">{children}</main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-grid">
          <div className="lp-footer-brand">
            <Wordmark size={26} />
            <p>The calling workspace for sales teams. Vani by DialTap listens to both sides of the call and keeps the next line ready.</p>
          </div>
          <nav aria-label="Product" className="lp-footer-col">
            <h2>Product</h2>
            <Link href="/#vani">Vani, the live assistant</Link>
            <Link href="/#managers">Dashboard for managers</Link>
            <Link href="/#setup">How setup works</Link>
            <Link href="/#security">Security and data</Link>
          </nav>
          <nav aria-label="Account" className="lp-footer-col">
            <h2>Account</h2>
            <Link href="/login">Sign in</Link>
            <Link href="/download">Download the Windows app</Link>
            <a href={DEMO_URL} target="_blank" rel="noopener">Book a demo</a>
          </nav>
          <nav aria-label="Legal" className="lp-footer-col">
            <h2>Legal</h2>
            <Link href="/privacy">Privacy policy</Link>
            <Link href="/terms">Terms of use</Link>
          </nav>
        </div>
        <div className="lp-wrap lp-footer-base">
          <span>© {new Date().getFullYear()} {COMPANY}. All rights reserved.</span>
          <a href="https://propelius.tech" target="_blank" rel="noopener">Built by Propelius</a>
        </div>
      </footer>
    </div>
  );
}
