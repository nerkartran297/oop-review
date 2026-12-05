'use client';

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import hljs from 'highlight.js/lib/core';
import java from 'highlight.js/lib/languages/java';
import xml from 'highlight.js/lib/languages/xml';
import bash from 'highlight.js/lib/languages/bash';
import katex from 'katex';

hljs.registerLanguage('java', java);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('bash', bash);

/** Inline math: `$...$` rendered with KaTeX. Falls back to the raw text if it does not parse. */
function TeX({ tex }: { tex: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(tex, { throwOnError: true, output: 'html', strict: 'ignore' });
    } catch {
      return null;
    }
  }, [tex]);
  return html ? <span className="math" dangerouslySetInnerHTML={{ __html: html }} /> : <span>{tex}</span>;
}

/** Text with `inline code` and $math$ spans. A literal dollar sign belongs inside backticks. */
function Inline({ text }: { text: string }) {
  const parts = text.split(/(`[^`\n]+`)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.length > 2 && p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
        const bits = p.split(/(\$[^$\n]+\$|\*\*[^*\n]+\*\*)/g);
        return (
          <Fragment key={i}>
            {bits.map((b, j) =>
              b.length > 2 && b.startsWith('$') && b.endsWith('$') ? (
                <TeX key={j} tex={b.slice(1, -1)} />
              ) : b.length > 4 && b.startsWith('**') && b.endsWith('**') ? (
                <strong key={j}>{b.slice(2, -2)}</strong>
              ) : (
                <Fragment key={j}>{b}</Fragment>
              )
            )}
          </Fragment>
        );
      })}
    </>
  );
}

type Item = { text: string; kids: Item[] };
const BULLET = /^( *)- (.*)$/;

/** Lines starting with "- " become bullets; every 2 leading spaces nest one level deeper. */
function toTree(lines: string[]): Item[] {
  const root: Item[] = [];
  const stack: { level: number; items: Item[] }[] = [{ level: -1, items: root }];
  for (const line of lines) {
    const m = BULLET.exec(line);
    if (!m) {
      // continuation line: append to the last bullet
      const top = stack[stack.length - 1].items;
      if (top.length) top[top.length - 1].text += ' ' + line.trim();
      continue;
    }
    const level = Math.floor(m[1].length / 2);
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    const parent = stack[stack.length - 1].items;
    const item = { text: m[2], kids: [] };
    parent.push(item);
    stack.push({ level, items: item.kids });
  }
  return root;
}

function List({ items }: { items: Item[] }) {
  return (
    <ul className="fmt-list">
      {items.map((it, i) => (
        <li key={i}>
          <Inline text={it.text} />
          {it.kids.length > 0 && <List items={it.kids} />}
        </li>
      ))}
    </ul>
  );
}

/** A text chunk without code fences: plain lines stay inline, runs of "- " lines become nested lists. */
function Blocks({ text }: { text: string }) {
  const lines = text.split('\n');
  if (!lines.some((l) => BULLET.test(l))) return <Inline text={text} />;
  const out: ReactNode[] = [];
  let buf: string[] = [];
  let listBuf: string[] = [];
  const flushText = () => {
    const t = buf.join('\n').trim();
    if (t) out.push(<div className="fmt-p" key={`p${out.length}`}><Inline text={t} /></div>);
    buf = [];
  };
  const flushList = () => {
    if (listBuf.length) out.push(<List key={`l${out.length}`} items={toTree(listBuf)} />);
    listBuf = [];
  };
  for (const l of lines) {
    if (BULLET.test(l) || (listBuf.length && /^ {2,}\S/.test(l))) {
      flushText();
      listBuf.push(l);
    } else {
      flushList();
      buf.push(l);
    }
  }
  flushText();
  flushList();
  return <>{out}</>;
}

/**
 * Rich text: ```lang fenced blocks become highlighted code blocks, "- " lines become (nested) bullet
 * lists, and the rest is inline text with `code`, **bold** and $math$.
 * Used for summary, points, notes, captions, table cells, quiz questions, options and explanations.
 */
export function Fmt({ text }: { text?: string }) {
  const parts = String(text ?? '').split(/```([a-z]*)\n?([\s\S]*?)\n?```/g);
  if (parts.length === 1) return <Blocks text={parts[0]} />;
  const out: ReactNode[] = [];
  for (let i = 0; i < parts.length; i += 3) {
    const t = parts[i].replace(/^\n+|\n+$/g, '');
    if (t) out.push(<Blocks key={`t${i}`} text={t} />);
    if (i + 2 < parts.length) out.push(<CodeBlock key={`c${i}`} src={parts[i + 2]} lang={parts[i + 1] || undefined} />);
  }
  return <>{out}</>;
}

function guessLang(src: string) {
  const t = src.trim();
  if (t.startsWith('<')) return 'xml';
  if (/^(\$ |git |cd |mkdir |ls |echo |cat |#)/m.test(t) && !/;\s*$/m.test(t)) return 'bash';
  return 'java';
}

export function CodeBlock({ src, lang, title }: { src: string; lang?: string; title?: string }) {
  const html = useMemo(() => {
    const l = lang && hljs.getLanguage(lang) ? lang : guessLang(src);
    try {
      return hljs.highlight(src, { language: l }).value;
    } catch {
      return null;
    }
  }, [src, lang]);
  return (
    <div className="code-wrap">
      {title && <div className="code-title">{title}</div>}
      <pre>{html ? <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} /> : <code>{src}</code>}</pre>
    </div>
  );
}

function isDark() {
  const t = document.documentElement.getAttribute('data-theme');
  if (t === 'dark') return true;
  if (t === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

let seq = 0;
export function Diagram({ src, title, caption }: { src: string; title?: string; caption?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: isDark() ? 'dark' : 'neutral',
          securityLevel: 'strict',
          fontFamily: 'IBM Plex Sans, sans-serif',
          gitGraph: { mainBranchName: 'main' },
        });
        const { svg } = await mermaid.render(`mmd-${++seq}`, src);
        if (alive && ref.current) ref.current.innerHTML = svg;
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [src]);

  return (
    <figure className="diagram-fig">
      {title && <figcaption className="diagram-title">{title}</figcaption>}
      {failed ? (
        <div className="diagram" data-failed="1" style={{ textAlign: 'left' }}>
          <div className="code-wrap">
            <pre>
              <code>{src}</code>
            </pre>
          </div>
        </div>
      ) : (
        <div className="diagram" ref={ref} aria-label={title || 'Sơ đồ'} />
      )}
      {caption && (
        <div className="diagram-caption">
          <Fmt text={caption} />
        </div>
      )}
    </figure>
  );
}

export function DataTable({ title, head, rows }: { title?: string; head: string[]; rows: string[][] }) {
  return (
    <div className="table-wrap">
      {title && <div className="table-title">{title}</div>}
      <table className="dt">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i}>
                <Fmt text={h} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>
                  <Fmt text={c} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
