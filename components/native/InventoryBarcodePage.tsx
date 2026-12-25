import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { MarkdownText, latestUpdatedAt, PageTable, RichText, type NativePageProps } from "./PageParts";
import { BulkBarcodeTool } from "./BulkBarcodeTool";

// The inventory article uses the same article template as the book-barcode
// page, but opens with the live tool (its words point at "the inventory
// preset above"), then the numbered evidence sections. The reader's path back
// to the book workflow is linked where the copy names it.
export function InventoryBarcodePage({ content, config, route }: NativePageProps) {
  const updatedAt = latestUpdatedAt(content);
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page methodology-page">
    <header className="inner-hero method-hero"><div className="site-container"><h1>{content.h1}</h1><RichText text={content.heroText} />{updatedAt ? <p className="table-date">Last updated <time dateTime={updatedAt}>{updatedAt}</time></p> : null}</div></header>
    <section className="page-section tool-section" id="tool"><div className="site-container"><BulkBarcodeTool inventory /></div></section>
    <div className="method-sections">{content.sections.map((section, index) => <section id={section.id} className={`page-section ${index % 2 ? "method-band" : ""}`} key={section.id}><div className="site-container method-layout"><div className="section-heading"><span className="method-number" aria-hidden="true">{index + 1}</span><h2>{section.title}</h2><CrossLinkBody text={section.body} /></div><div className="method-evidence">
      {section.items ? <dl className="method-records">{section.items.map((item) => <div key={item.title}><dt>{item.title}</dt><dd><CrossLinkBody text={item.body} /></dd></div>)}</dl> : null}
      {section.steps ? <ol className="method-steps">{section.steps.map((step) => <li key={step.title}><h3>{step.title}</h3><CrossLinkBody text={step.body} /></li>)}</ol> : null}
      <PageTable section={section} />
    </div></div></section>)}</div>
  </main><SiteFooter config={config} route={route.path} /></>;
}

// The approved copy writes cross-references as markdown links; MarkdownText
// renders each label as a real anchor so the reader can follow it instead of
// seeing brackets.
function CrossLinkBody({ text }: { text: string }) {
  return <MarkdownText text={text} />;
}
