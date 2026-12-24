import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { MarkdownText, PageTable, RichText, type NativePageProps } from "./PageParts";
import { BulkBarcodeTool } from "./BulkBarcodeTool";

// The Code 128 article reuses the same methodology article template as the
// inventory and books pages: the same hero, the same numbered evidence
// sections and the same footer. Its tool sits first — the approved copy says
// "the bulk generator below" — with Code 128 preselected, so the reader's
// path back to the two sibling pages is the related-pages gallery at the end.
export function Code128BarcodePage({ content, config, route }: NativePageProps) {
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page methodology-page">
    <header className="inner-hero method-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text={content.heroText} /></div></header>
    <section className="page-section tool-section" id="tool"><div className="site-container"><BulkBarcodeTool inventory /></div></section>
    <div className="method-sections">{content.sections.map((section, index) => <section id={section.id} className={`page-section ${index % 2 ? "method-band" : ""}`} key={section.id}><div className="site-container method-layout"><div className="section-heading"><span className="method-number" aria-hidden="true">{index + 1}</span><h2>{section.title}</h2><MarkdownText text={section.body} /></div><div className="method-evidence">
      {section.items ? <dl className="method-records">{section.items.map((item) => <div key={item.title}><dt>{item.title}</dt><dd><MarkdownText text={item.body} /></dd></div>)}</dl> : null}
      {section.steps ? <ol className="method-steps">{section.steps.map((step) => <li key={step.title}><h3>{step.title}</h3><MarkdownText text={step.body} /></li>)}</ol> : null}
      <PageTable section={section} />
    </div></div></section>)}</div>
    {content.faq?.length ? <section className="page-section faq-section" id="questions"><div className="site-container section-inner"><h2>Code 128 questions</h2><div className="faq-list">{content.faq.map((item) => <details key={item.question}><summary>{item.question}</summary><MarkdownText text={item.answer} /></details>)}</div></div></section> : null}
    <section className="page-section" id="related-pages"><div className="site-container section-inner"><h2>Related pages</h2><div className="ss-cards">
      <article className="card text-item"><h3>Bulk barcode generator for inventory</h3><MarkdownText text="For a full inventory sheet with its own inventory preset, the bulk generator covers every row." /><a className="button button-secondary" href="/barcode-generator-for-inventory/"><span>Open the inventory generator</span></a></article>
      <article className="card text-item"><h3>Barcode creator for books</h3><MarkdownText text="For ISBN lookups, cover text and print-ready book labels, the books page handles the same job for titles." /><a className="button button-secondary" href="/barcode-creator-for-books/"><span>Open the book barcode creator</span></a></article>
    </div></div></section>
  </main><SiteFooter config={config} route={route.path} /></>;
}
