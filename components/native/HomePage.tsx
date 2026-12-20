import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent, Route, SiteConfig } from "@/lib/content";
import { BulkBarcodeTool } from "./BulkBarcodeTool";
import { ResultsCounter } from "@/components/ResultsCounter";
import { contentOf, latestUpdatedAt, MarkdownText, PageTable, RichText, type NativePageProps } from "./PageParts";

function ItemGrid({ section }: { section: PageContent["sections"][number] }) {
  return <div className="item-grid">{section.items?.map((item) => <article className="text-item" key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div>;
}

function HomeSection({ section }: { section: PageContent["sections"][number] }) {
  if (section.id === "how-it-works") return <section id={section.id} className="page-section home-workflow"><div className="site-container section-inner"><h2>{section.title}</h2><RichText text={section.body} className="section-lede" /><ol className="workflow-map">{section.steps?.map((step, index) => <li key={step.title}><span className="workflow-map-step">{index + 1}</span><div className="workflow-map-body"><span className="workflow-map-rule">{step.rule}</span><h3>{step.title}</h3><span className="workflow-map-outcome">{step.outcome}</span></div></li>)}</ol><div className="workflow-steps">{section.steps?.map((step, index) => <article key={step.title}><span className="step-number" aria-hidden="true">{index + 1}</span><div><h3>{step.title}</h3><RichText text={step.body} /></div></article>)}</div></div></section>;
  if (section.id === "invalid-rows") return <section id={section.id} className="page-section tone-band"><div className="site-container section-inner"><div className="section-heading"><h2>{section.title}</h2><RichText text={section.body} /></div><PageTable section={section} /></div></section>;
  if (section.id === "pricing-teaser") return <section id={section.id} className="page-section pricing-teaser"><div className="site-container section-inner"><h2>{section.title}</h2><RichText text={section.body} className="section-lede" /><div className="tier-strip">{section.items?.map((item) => <article key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div><a className="text-link" href="/pricing/">Compare all plan limits and export formats</a></div></section>;
  if (section.id === "closing-cta") return <section id={section.id} className="page-section closing-section"><div className="site-container closing-inner"><h2>{section.title}</h2><RichText text={section.body} /><a className="primary-link" href="#tool">Generate barcodes now</a></div></section>;
  return <section id={section.id} className="page-section"><div className="site-container section-inner">{section.eyebrow ? <p className="section-eyebrow">{section.eyebrow}</p> : null}<h2>{section.title}</h2><RichText text={section.id === "back-to-tool" ? section.body.replace("](/)", "](/#tool)") : section.body} className="section-lede" /><ItemGrid section={section} /></div></section>;
}

export function HomePage({ route, content, config, language = "en" }: NativePageProps & { route: Route; content: PageContent; config: SiteConfig }) {
  const strings = uiStringsFor(language);
  const updatedAt = latestUpdatedAt(content);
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
      {contentOf(content).map((section) => <HomeSection section={section} key={section.id} />)}
      {content.faq?.length ? <section className="page-section faq-section" id="questions"><div className="site-container section-inner"><h2>Bulk barcode questions</h2><div className="faq-list">{content.faq.map((item) => <details key={item.question}><summary>{item.question}</summary><MarkdownText text={item.answer} /></details>)}</div></div></section> : null}
      <section id="closing-cta" className="page-section page-closing"><div className="site-container section-inner"><h2>Ready to label your batch?</h2><p>The tool is at the top of this page; everything above explains what it checks and how it exports.</p><a className="button button-primary" href="#tool">Add barcode values</a></div></section>
    </main>
    <SiteFooter config={config} route={route.path} language={language} />
  </div>;
}
