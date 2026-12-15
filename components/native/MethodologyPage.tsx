import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { PageTable, RichText, type NativePageProps } from "./PageParts";

export function MethodologyPage({ content, config, route }: NativePageProps) {
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page methodology-page">
    <header className="inner-hero method-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text={content.heroText} /><div className="hero-actions">{content.ctas.map((cta) => <a key={cta.href} className={`button ${cta.primary ? "button-primary" : "button-secondary"}`} href={cta.href}>{cta.label}</a>)}</div></div></header>
    <div className="method-sections">{content.sections.map((section, index) => <section id={section.id} className={`page-section ${index % 2 ? "method-band" : ""}`} key={section.id}><div className="site-container method-layout"><div className="section-heading"><span className="method-number" aria-hidden="true">{index + 1}</span><h2>{section.title}</h2><RichText text={section.body} /></div><div className="method-evidence">
      {section.items ? <dl className="method-records">{section.items.map((item) => <div key={item.title}><dt>{item.title}</dt><dd><RichText text={item.body} /></dd></div>)}</dl> : null}
      {section.steps ? <ol className="method-steps">{section.steps.map((step) => <li key={step.title}><h3>{step.title}</h3><RichText text={step.body} /></li>)}</ol> : null}
      <PageTable section={section} />
    </div></div></section>)}</div>
  </main><SiteFooter config={config} route={route.path} /></>;
}
