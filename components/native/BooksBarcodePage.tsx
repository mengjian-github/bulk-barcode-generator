import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { MarkdownText, PageTable, RichText, type NativePageProps } from "./PageParts";
import { BooksBarcodeTool } from "./BooksBarcodeTool";

// The book-barcode article reuses the methodology article template: the same
// hero, the same numbered evidence sections (items, steps, table) and the same
// footer. The only addition is the FAQ block, which this page's content carries.
export function BooksBarcodePage({ content, config, route }: NativePageProps) {
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page methodology-page">
    <header className="inner-hero method-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text={content.heroText} /><div className="hero-actions">{content.ctas.map((cta) => <a key={cta.href} className={`button ${cta.primary ? "button-primary" : "button-secondary"}`} href={cta.href}>{cta.label}</a>)}</div></div></header>
    <div className="method-sections">{content.sections.map((section, index) => <section id={section.id} className={`page-section ${index % 2 ? "method-band" : ""}`} key={section.id}><div className="site-container method-layout"><div className="section-heading"><span className="method-number" aria-hidden="true">{index + 1}</span><h2>{section.title}</h2><RichText text={section.body} /></div><div className="method-evidence">
      {section.items ? <dl className="method-records">{section.items.map((item) => <div key={item.title}><dt>{item.title}</dt><dd><RichText text={item.body} /></dd></div>)}</dl> : null}
      {section.steps ? <ol className="method-steps">{section.steps.map((step) => <li key={step.title}><h3>{step.title}</h3><RichText text={step.body} /></li>)}</ol> : null}
      <PageTable section={section} />
    </div></div></section>)}</div>
    <section className="page-section tool-section" id="tool"><div className="site-container"><BooksBarcodeTool /></div></section>
    {content.faq?.length ? <section className="page-section faq-section" id="questions"><div className="site-container section-inner"><h2>Book barcode questions</h2><div className="faq-list">{content.faq.map((item) => <details key={item.question}><summary>{item.question}</summary><MarkdownText text={item.answer} /></details>)}</div></div></section> : null}
  </main><SiteFooter config={config} route={route.path} /></>;
}
