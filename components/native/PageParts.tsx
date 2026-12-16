import Link from "next/link";
import type { PageContent, PageProps, PageSection, SiteConfig, Route } from "@/lib/content";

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

export function RichText({ text, className = "" }: { text: string; className?: string }) {
  return <div className={`rich-text ${className}`}>{text.split(/\n\n+/).filter(Boolean).map((paragraph, index) => <MarkdownText key={index} text={paragraph} />)}</div>;
}

export function PageTable({ section }: { section: PageSection }) {
  if (!section.table) return null;
  const table = section.table;
  return <figure className="table-figure">
    {table.caption ? <figcaption>{table.caption}</figcaption> : null}
    <div className="ss-scroll" tabIndex={0}>
      <table className="data-table"><thead><tr>{table.columns.map((column) => <th scope="col" key={column}>{column}</th>)}</tr></thead>
        <tbody>{table.rows.map((row, index) => <tr key={index}>{row.cells.map((cell, cellIndex) => cellIndex === 0 ? <th scope="row" key={cellIndex}>{cell}</th> : <td key={cellIndex} data-column={table.columns[cellIndex]}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
    {table.lastCheckedAt ? <p className="table-date">Checked <time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time></p> : null}
  </figure>;
}

export function StandardSection({ section, children, className = "" }: { section: PageSection; children?: React.ReactNode; className?: string }) {
  return <section id={section.id} className={`page-section ${className}`}>
    <div className="site-container section-inner">
      <h2>{section.title}</h2>
      {children ?? <RichText text={section.body} />}
    </div>
  </section>;
}

export function latestUpdatedAt(content: PageContent): string | null {
  const found: string[] = [];
  const scan = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(scan); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if ((key === "dateModified" || key === "datePublished") && typeof child === "string") {
        const match = child.match(/\d{4}-\d{2}-\d{2}/);
        if (match) found.push(match[0]);
      }
      scan(child);
    }
  };
  scan(content.schema);
  return found.sort().at(-1) ?? null;
}

export function contentOf(content: PageContent): PageSection[] {
  return content.sections ?? [];
}

export type NativePageProps = PageProps & { content: PageContent; config: SiteConfig; route: Route };
