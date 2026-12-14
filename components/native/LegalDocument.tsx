import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { RichText, type NativePageProps } from "./PageParts";

export function LegalDocument({ content, config, route }: NativePageProps) {
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page legal-page">
    <header className="inner-hero legal-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text={content.heroText} /><div className="hero-actions">{content.ctas.map((cta) => <a key={cta.href} className={`button ${cta.primary ? "button-primary" : "button-secondary"}`} href={cta.href}>{cta.label}</a>)}</div></div></header>
    <div className="site-container legal-layout"><aside className="legal-index"><nav aria-label="On this page"><h2>On this page</h2>{content.sections.map((section) => <a key={section.id} href={`#${section.id}`}>{section.title}</a>)}</nav></aside><div className="legal-sections">{content.sections.map((section) => <section id={section.id} className="legal-section" key={section.id}><h2>{section.title}</h2><RichText text={section.body} />{section.items ? <div className="legal-items">{section.items.map((item) => <article key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div> : null}{section.steps ? <ol>{section.steps.map((step) => <li key={step.title}><h3>{step.title}</h3><RichText text={step.body} /></li>)}</ol> : null}</section>)}</div></div>
  </main><SiteFooter config={config} route={route.path} /></>;
}
