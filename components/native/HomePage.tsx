import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent, Route, SiteConfig } from "@/lib/content";
import { BulkBarcodeTool } from "./BulkBarcodeTool";
import { ResultsCounter } from "@/components/ResultsCounter";
import { contentOf, latestUpdatedAt, MarkdownText, PageTable, RichText, type NativePageProps } from "./PageParts";

function ItemGrid({ section }: { section: PageContent["sections"][number] }) {
  return <div className="item-grid">{section.items?.map((item) => <article className="text-item" key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div>;
}

function WorkflowDiagram() {
  const rows = [
    { n: 1, value: "SKU-0001", valid: true, bars: [4, 9, 3, 10, 6, 12, 5, 8] },
    { n: 2, value: "SKU-0002", valid: true, bars: [7, 4, 11, 5, 9, 3, 12, 6] },
    { n: 3, value: "SKU-000?", valid: false, bars: [] },
    { n: 4, value: "SKU-0004", valid: true, bars: [3, 8, 5, 12, 6, 10, 4, 9] },
  ];
  return (
    <figure className="workflow-diagram" role="img" aria-label="Diagram of the batch flow: pasted spreadsheet rows are validated, flagged rows keep their original line number, and valid rows become barcodes exported in the order they were pasted.">
      <svg viewBox="0 0 720 240" className="workflow-diagram-svg" aria-hidden="true">
        <rect x="8" y="8" width="250" height="224" rx="10" className="wd-panel" />
        <text x="24" y="34" className="wd-label">Pasted spreadsheet rows</text>
        {rows.map((row, i) => {
          const y = 52 + i * 44;
          return (
            <g key={row.n} className={row.valid ? "wd-row" : "wd-row wd-row-invalid"}>
              <rect x="24" y={y} width="218" height="34" rx="6" className="wd-row-box" />
              <text x="40" y={y + 22} className="wd-row-num">{row.n}</text>
              <text x="66" y={y + 22} className="wd-row-value">{row.value}</text>
              <rect x="200" y={y + 10} width="14" height="14" rx="3" className={row.valid ? "wd-check" : "wd-flag"} />
            </g>
          );
        })}
        <path d="M266 120 h50 l-12 -8 m12 8 l-12 8" className="wd-arrow" />
        <g transform="translate(340 8)">
          <rect x="0" y="0" width="240" height="224" rx="10" className="wd-panel wd-panel-accent" />
          <text x="18" y="30" className="wd-label">Barcodes in original order</text>
          <g transform="translate(18 48)">
            {rows.map((row, i) => {
              const y = i * 44;
              return (
                <g key={row.n}>
                  {row.bars.map((h, j) => <rect key={j} x={20 + j * 9} y={y + 20 - h} width="3.5" height={h} className="wd-bar" />)}
                  <rect x="0" y={y} width="10" height="32" rx="2" className="wd-spine" />
                  <text x={20} y={y + 45} className="wd-row-num">row {row.n}</text>
                </g>
              );
            })}
          </g>
        </g>
        <path d="M590 120 h60 l-12 -8 m12 8 l-12 8" className="wd-arrow" />
        <g transform="translate(662 96)">
          <rect x="0" y="0" width="46" height="48" rx="6" className="wd-zip" />
          <text x="10" y="30" className="wd-row-value">ZIP</text>
        </g>
      </svg>
      <figcaption>One pasted column becomes one barcode per valid row; a flagged row keeps its original line number and the rest export in pasted order.</figcaption>
    </figure>
  );
}

function HomeSection({ section }: { section: PageContent["sections"][number] }) {
  if (section.id === "how-it-works") return <section id={section.id} className="page-section home-workflow"><div className="site-container section-inner"><h2>{section.title}</h2><RichText text={section.body} className="section-lede" /><ol className="workflow-map">{section.steps?.map((step, index) => <li key={step.title}><span className="workflow-map-step">{index + 1}</span><div className="workflow-map-body"><span className="workflow-map-rule">{step.rule}</span><h3>{step.title}</h3><span className="workflow-map-outcome">{step.outcome}</span></div></li>)}</ol><WorkflowDiagram /></div></section>;
  if (section.id === "invalid-rows") return <section id={section.id} className="page-section tone-band"><div className="site-container section-inner"><div className="section-heading"><h2>{section.title}</h2><RichText text={section.body} /></div><PageTable section={section} /></div></section>;
  if (section.id === "pricing-teaser") return <section id={section.id} className="page-section pricing-teaser"><div className="site-container section-inner"><h2>{section.title}</h2><RichText text={section.body} className="section-lede" /><div className="tier-strip">{section.items?.map((item) => <article key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div><a className="text-link" href="/pricing/">Compare all plan limits and export formats</a></div></section>;
  if (section.id === "closing-cta") return <section id={section.id} className="page-section closing-section"><div className="site-container closing-inner"><h2>{section.title}</h2><RichText text={section.body} /><a className="primary-link" href="#tool">Generate barcodes now</a></div></section>;
  return <section id={section.id} className="page-section"><div className="site-container section-inner">{section.eyebrow ? <p className="section-eyebrow">{section.eyebrow}</p> : null}<h2>{section.title}</h2><RichText text={section.id === "back-to-tool" ? section.body.replace("](/)", "](/#tool)") : section.body} className="section-lede" /><ItemGrid section={section} /></div></section>;
}

export function HomePage({ route, content, config, language = "en" }: NativePageProps & { route: Route; content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(language);
  const updatedAt = latestUpdatedAt(content);
  const backToTool = contentOf(content).find((section) => section.id === "back-to-tool");
  const closingLine = backToTool ? backToTool.body.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") : "";
  return <div className="site-shell home-page">
    <SiteHeader config={config} route={route.path} language={language} />
    <main id="main-content">
      <section className="home-hero" aria-labelledby="home-title">
        <div className="site-container">
          <div className="home-title-row"><h1 id="home-title">{content.h1}</h1></div>
          <BulkBarcodeTool strings={strings.home} />
          <ResultsCounter />
          <div className="home-lede"><RichText text={content.heroText} /></div>
          {updatedAt ? <p className="table-date">Last updated <time dateTime={updatedAt}>{updatedAt}</time></p> : null}
        </div>
      </section>
      {contentOf(content).filter((section) => section.id !== "back-to-tool").map((section) => <HomeSection section={section} key={section.id} />)}
      {content.faq?.length ? <section className="page-section faq-section" id="questions"><div className="site-container section-inner"><h2>Bulk barcode questions</h2><div className="faq-list">{content.faq.map((item) => <details key={item.question}><summary>{item.question}</summary><MarkdownText text={item.answer} /></details>)}</div></div></section> : null}
      {backToTool ? <section className="page-section closing-section" id={backToTool.id}><div className="site-container section-inner"><h2>{backToTool.title}</h2><p className="section-lede">{closingLine}</p><a className="ss-primary" href="#tool">{strings.home.generateAction.replace("{count}", "").replace(/\s+/g, " ").trim()}</a></div></section> : null}
    </main>
    <SiteFooter config={config} route={route.path} language={language} />
  </div>;
}
