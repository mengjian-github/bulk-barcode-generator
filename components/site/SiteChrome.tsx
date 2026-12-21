"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/content";
import { AccountArea } from "@/components/AccountArea";
import { SiteEvents } from "@/components/SiteEvents";
import { uiStringsFor } from "@/lib/ui-strings";

type ChromeProps = { config: SiteConfig; route: string; currentPath?: string; language?: string; messages?: Record<string, unknown> };

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return <span className={`brand-lockup ${compact ? "brand-lockup--compact" : ""}`}>
    <svg className="brand-symbol" width="38" height="38" viewBox="0 0 38 38" aria-hidden="true">
      <rect width="38" height="38" rx="6" fill="currentColor" />
      <path d="M9 8h3v22H9zm6 0h2v22h-2zm5 0h4v22h-4zm7 0h2v22h-2z" fill="var(--paper)" />
      <path d="M8 26h22v4H8z" fill="var(--yellow)" />
    </svg>
    <span className="brand-words"><strong>Bulk Barcode</strong><span>Generator</span></span>
  </span>;
}

export function SiteHeader({ config, route, currentPath, language = "en" }: ChromeProps) {
  const strings = uiStringsFor(language);
  const pathname = usePathname();
  const activePath = currentPath ?? pathname ?? route;
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [activePath]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);
  return <>
    <a className="ss-skip-link" href="#main-content">Skip to main content</a>
    <header className="site-header">
    <SiteEvents />
    <div className="header-inner">
      <a className="brand-link" href="/" aria-label={config.brandName}>{config.brandLogo ? <img className="brand-logo" src={config.brandLogo} alt={config.brandName} /> : <BrandMark />}</a>
      <nav className="desktop-nav" aria-label="Primary navigation">
        {config.nav.map((item) => <a key={item.href} href={item.href} aria-current={activePath === item.href ? "page" : undefined}>{item.label}</a>)}
      </nav>
      <div className="header-actions">
        <AccountArea />
        <button className="menu-toggle" type="button" aria-expanded={open} aria-controls="mobile-navigation" aria-label={open ? strings.chrome.close : strings.chrome.menu} onClick={() => setOpen((value) => !value)}>
          <span aria-hidden="true">{open ? "×" : "☰"}</span>
        </button>
      </div>
    </div>
    <nav id="mobile-navigation" className={`mobile-nav ${open ? "is-open" : ""}`} aria-label="Mobile navigation" hidden={!open}>
      {config.nav.map((item) => <a key={item.href} href={item.href} aria-current={activePath === item.href ? "page" : undefined}>{item.label}</a>)}
      <AccountArea layout="list" />
    </nav>
  </header>
  </>;
}

export function SiteFooter({ config }: ChromeProps) {
  const strings = uiStringsFor("en");
  return <footer className="site-footer">
    <div className="footer-inner">
      <div className="footer-brand"><a href="/" aria-label={config.brandName}><BrandMark /></a><p>{config.footerNote}</p></div>
      <div className="footer-groups">
        {config.footerGroups?.map((group) => <nav key={group.title} aria-label={group.title}><h2>{group.title}</h2>{group.links.map((link) => <a key={link.href} href={link.href}>{link.label}</a>)}</nav>)}
      </div>
    </div>
    <div className="footer-bottom"><span>© {new Date().getFullYear()} {config.brandName}</span><span className="footer-fineprint">Files are processed on your device.</span></div>
  </footer>;
}
