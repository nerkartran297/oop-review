'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import hljs from 'highlight.js/lib/core';
import java from 'highlight.js/lib/languages/java';
import xml from 'highlight.js/lib/languages/xml';
import bash from 'highlight.js/lib/languages/bash';

hljs.registerLanguage('java', java);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('bash', bash);

/** Text with `inline code` spans. */
export function Fmt({ text }: { text?: string }) {
  const parts = String(text ?? '').split(/(`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.length > 2 && p.startsWith('`') && p.endsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : <Fragment key={i}>{p}</Fragment>
      )}
    </>
  );
}

export function CodeBlock({ src }: { src: string }) {
  const html = useMemo(() => {
    const t = src.trim();
    const lang = t.startsWith('<') ? 'xml' : /^(\$|git |cd |mkdir |ls )/.test(t) ? 'bash' : 'java';
    try {
      return hljs.highlight(src, { language: lang }).value;
    } catch {
      return null;
    }
  }, [src]);
  return (
    <div className="code-wrap">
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
export function Diagram({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({ startOnLoad: false, theme: isDark() ? 'dark' : 'neutral', securityLevel: 'strict', fontFamily: 'IBM Plex Sans, sans-serif' });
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

  if (failed) {
    return (
      <div className="diagram" style={{ textAlign: 'left' }}>
        <div className="code-wrap">
          <pre>
            <code>{src}</code>
          </pre>
        </div>
      </div>
    );
  }
  return <div className="diagram" ref={ref} aria-label="Sơ đồ" />;
}
