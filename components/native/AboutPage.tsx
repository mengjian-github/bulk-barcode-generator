import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { RichText, type NativePageProps } from "./PageParts";

export function AboutPage({ content, config, route }: NativePageProps) {
  const [made, boundaries, owner] = content.sections;
  return <><SiteHeader config={config} route={route.path} /><main id="main-content" className="inner-page about-page">
    <header className="inner-hero about-hero"><div className="site-container about-hero-grid"><div><h1>{content.h1}</h1><RichText text={content.heroText} /><div className="hero-actions">{content.ctas.map((cta) => <a key={cta.href} className={`button ${cta.primary ? "button-primary" : "button-secondary"}`} href={cta.href}>{cta.label}</a>)}</div></div><div className="about-bars" aria-hidden="true">{[3,1,2,4,1,3,2,1,4,2,1,3,1,2,4,1,3,2].map((width, index) => <i key={index} style={{ width: `${width * 5}px` }} />)}<span /></div></div></header>
    <section id={made.id} className="page-section about-process"><div className="site-container"><h2>{made.title}</h2><RichText text={made.body} /><div className="about-flow">{made.items?.map((item, index) => <article key={item.title}><span>{index + 1}</span><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div></div></section>
    <section id={boundaries.id} className="page-section boundaries-section"><div className="site-container boundary-grid"><div><h2>{boundaries.title}</h2><RichText text={boundaries.body} /></div><div className="boundary-list">{boundaries.items?.map((item) => <article key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div></div></section>
    <section id={owner.id} className="page-section owner-section"><div className="site-container"><h2>{owner.title}</h2><RichText text={owner.body} /><div className="owner-facts">{owner.items?.map((item) => <article key={item.title}><h3>{item.title}</h3><RichText text={item.body} /></article>)}</div><a className="text-link" href="/contact/#message-form">Contact the owner</a></div></section>
  </main><SiteFooter config={config} route={route.path} /></>;
}
