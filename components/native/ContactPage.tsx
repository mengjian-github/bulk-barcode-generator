import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { RichText, type NativePageProps } from "./PageParts";
import { ContactForm } from "./ContactForm";

export function ContactPage({ content, config, route }: NativePageProps) {
  const [details, scope] = content.sections;
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page contact-page">
    <header className="inner-hero contact-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text={content.heroText} /><div className="hero-actions">{content.ctas.map((cta) => <a key={cta.href} className={`button ${cta.primary ? "button-primary" : "button-secondary"}`} href={cta.href}>{cta.label}</a>)}</div></div></header>
    <section id="message-form" className="contact-workspace"><div className="site-container contact-grid"><div className="contact-details-col"><h2>{details.title}</h2><div className="contact-details" id="message-details"><RichText text={details.body} /><ol className="contact-checklist">{details.items?.map((item) => <li key={item.title}><RichText text={item.body} /></li>)}</ol></div></div><ContactForm /></div></section>
    <section id={scope.id} className="page-section"><div className="site-container"><h2>{scope.title}</h2><RichText text={scope.body} /><div className="scope-grid">{scope.items?.map((item) => <article key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div></div></section>
  </main><SiteFooter config={config} route={route.path} /></>;
}
