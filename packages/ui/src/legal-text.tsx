import { Fragment, type ReactNode } from 'react';

/**
 * Legal text (the Funding Terms) is written by staff in a small, fixed format and shown on the
 * public site. Nothing in it becomes HTML: it is parsed into blocks and rendered as React elements,
 * so a link can only go where a link is allowed to go.
 *
 *   ## 2. Access to your records {#financial-records}   a heading, with an optional anchor
 *   - an item                                            a bulleted list (consecutive lines)
 *   any other lines                                      a paragraph (blank line ends it)
 *   **bold**   [label](https://…, mailto:…, or /path)    inside any of the above
 */
export type LegalInline = { text: string; bold?: boolean; href?: string };
export type LegalBlock =
  | { kind: 'heading'; id?: string; text: LegalInline[] }
  | { kind: 'paragraph'; text: LegalInline[] }
  | { kind: 'list'; items: LegalInline[][] };

const SAFE_HREF = /^(https?:\/\/|mailto:|\/(?!\/))/i;

export function parseLegalInline(src: string): LegalInline[] {
  const out: LegalInline[] = [];
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let at = 0;
  for (const m of src.matchAll(re)) {
    if (m.index! > at) out.push({ text: src.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ text: m[1], bold: true });
    else if (SAFE_HREF.test(m[3]!)) out.push({ text: m[2]!, href: m[3]! });
    else out.push({ text: m[2]! }); // an unsafe link keeps its words and loses the link
    at = m.index! + m[0].length;
  }
  if (at < src.length) out.push({ text: src.slice(at) });
  return out;
}

export function parseLegalText(body: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'paragraph', text: parseLegalInline(para.join(' ')) });
    if (list.length) blocks.push({ kind: 'list', items: list.map(parseLegalInline) });
    para = [];
    list = [];
  };
  for (const raw of body.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const h = /^#{1,3}\s+(.*?)(?:\s*\{#([a-z0-9-]{1,60})\})?$/i.exec(line);
    if (h) {
      flush();
      blocks.push({ kind: 'heading', id: h[2]?.toLowerCase(), text: parseLegalInline(h[1]!) });
      continue;
    }
    const li = /^[-*]\s+(.*)$/.exec(line);
    if (li) {
      if (para.length) flush();
      list.push(li[1]!);
      continue;
    }
    if (list.length) flush();
    para.push(line);
  }
  flush();
  return blocks;
}

function Inline({ parts }: { parts: LegalInline[] }) {
  return (
    <>
      {parts.map((p, i) => {
        const content = p.bold ? <strong>{p.text}</strong> : p.text;
        return p.href ? (
          <a
            key={i}
            href={p.href}
            {...(/^https?:/i.test(p.href) ? { rel: 'noopener noreferrer' } : {})}
          >
            {content}
          </a>
        ) : (
          <Fragment key={i}>{content}</Fragment>
        );
      })}
    </>
  );
}

/** Renders legal text written in the format above. Headings are h2. */
export function LegalText({ body, className }: { body: string; className?: string }): ReactNode {
  return (
    <div className={className}>
      {parseLegalText(body).map((b, i) =>
        b.kind === 'heading' ? (
          <h2 key={i} id={b.id}>
            <Inline parts={b.text} />
          </h2>
        ) : b.kind === 'list' ? (
          <ul key={i}>
            {b.items.map((it, j) => (
              <li key={j}>
                <Inline parts={it} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={i}>
            <Inline parts={b.text} />
          </p>
        ),
      )}
    </div>
  );
}
