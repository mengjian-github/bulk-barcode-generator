import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { PageTable, RichText, type NativePageProps } from "./PageParts";
import { BulkBarcodeTool } from "./BulkBarcodeTool";

// The inventory article uses the same article template as the book-barcode
// page, but opens with the live tool (its words point at "the inventory
// preset above"), then the numbered evidence sections. The reader's path back
// to the book workflow is linked where the copy names it.
export function InventoryBarcodePage({ content, config, route }: NativePageProps) {
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page methodology-page">
    <header className="inner-hero method-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text={content.heroText} /></div></header>
    <section className="page-section tool-section" id="tool"><div className="site-container"><BulkBarcodeTool inventory /></div></section>
    <div className="method-sections">{content.sections.map((section, index) => <section id={section.id} className={`page-section ${index % 2 ? "method-band" : ""}`} key={section.id}><div className="site-container method-layout"><div className="section-heading"><span className="method-number" aria-hidden="true">{index + 1}</span><h2>{section.title}</h2><RichText text={linkCrossLinks(section.body)} /></div><div className="method-evidence">
      {section.items ? <dl className="method-records">{section.items.map((item) => <div key={item.title}><dt>{item.title}</dt><dd><RichText text={linkCrossLinks(item.body)} /></dd></div>)}</dl> : null}
      {section.steps ? <ol className="method-steps">{section.steps.map((step) => <li key={step.title}><h3>{step.title}</h3><RichText text={linkCrossLinks(step.body)} /></li>)}</ol> : null}
      <PageTable section={section} />
    </div></div></section>)}</div>
  </main><SiteFooter config={config} route={route.path} /></>;
}

// The approved copy writes this cross-reference as a markdown link; render the
// label as a real anchor so the reader can follow it instead of seeing brackets.
function linkCrossLinks(text: string): string {
  return text.replace(
    /\[barcode creator for books\]\(([^)]+)\)/g,
    (_match, href: string) => `<a href="${href}">barcode creator for books</a>`,
  );
}
