import type { ContentBlock, CopyBlock, ContentValue, PageContent, PageProps, SiteConfig } from "@/lib/content";
import Link from "next/link";

export function textOf(value: ContentValue): string {
  return typeof value === "string" ? value : "";
}

export function blockText(block: CopyBlock): string {
  return block.body ?? block.text ?? block.quote ?? block.answer ?? block.summary ?? block.note ?? "";
}

export function MarkdownText({ text, className = "" }: { text: string; className?: string }) {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return <p className={className}>{parts.map((part, index) => {
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) return link[2].startsWith("/") ? <Link key={index} href={link[2]}>{link[1]}</Link> : <a key={index} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>;
    if (part.startsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={index}>{part.slice(1, -1)}</code>;
    return <span key={index}>{part}</span>;
  })}</p>;
}

export function CopyContent({ block }: { block: CopyBlock }) {
  return <div className="copy-block">
    {blockText(block).split(/\n\n+/).filter(Boolean).map((paragraph, index) => <MarkdownText key={index} text={paragraph} />)}
    {block.bullets?.length ? <ul>{block.bullets.map((item) => <li key={item}>{item}</li>)}</ul> : null}
    {block.list?.length ? <ul>{block.list.map((item) => <li key={item}>{item}</li>)}</ul> : null}
    {block.items?.length ? <dl className="copy-definitions">{block.items.map((item) => <div key={`${item.label ?? item.term}-${item.value ?? item.definition}`}><dt>{item.label ?? item.term}</dt><dd>{item.value ?? item.definition}</dd></div>)}</dl> : null}
  </div>;
}

export function StandardSection({ section, children, className = "" }: { section: ContentBlock; children?: React.ReactNode; className?: string }) {
  return <section id={section.id} className={`page-section ss-lines ${className}`}>
    <div className="ss-container section-inner">
      <div className="section-heading"><h2>{section.title}</h2></div>
      {children ?? <div className="section-copy">{section.blocks?.map((block, index) => <CopyContent block={block} key={block.id ?? index} />)}</div>}
    </div>
  </section>;
}

export function contentOf(content: PageContent): ContentBlock[] {
  return content.sections ?? [];
}

export type NativePageProps = PageProps & { content: PageContent; config: SiteConfig };
