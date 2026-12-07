'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ORDER, allCards, allQuestions, shuffle, type Lecture } from '../lib/data';
import { Cards } from './Cards';
import { Quiz } from './Quiz';
import { CodeBlock, DataTable, Diagram, Fmt } from './Rich';
import { useStore } from './StoreProvider';

type Tab = 'summary' | 'terms' | 'cards' | 'quiz';

function Summary({ d }: { d: Lecture }) {
  const { store, update } = useStore();
  const secs = d.sections || [];
  const idx = ORDER.indexOf(d.id);
  const prev = ORDER[idx - 1];
  const next = ORDER[idx + 1];
  const done = !!store.done[d.id];

  return (
    <div>
      {d.id === '02-2' && (
        <Link className="sbx-cta" href="/git-sandbox/">
          <b>$_ Git terminal sandbox</b>
          <span>Vọc tay bằng lệnh thật: add, commit, branch, merge, conflict, push bị reject… trên repo giả lập, không sợ hỏng.</span>
        </Link>
      )}
      {d.summary && (
        <div className="summary-box">
          <Fmt text={d.summary} />
        </div>
      )}
      {secs.length > 2 && (
        <div className="toc">
          {secs.map((s, i) => (
            <a key={i} href={`#sec-${i}`}>
              {s.heading}
            </a>
          ))}
        </div>
      )}
      {secs.map((s, i) => (
        <section className="sec" id={`sec-${i}`} key={i}>
          <h2>{s.heading}</h2>
          {s.points && s.points.length > 0 && (
            <ul>
              {s.points.map((p, j) => (
                <li key={j}>
                  <Fmt text={p} />
                </li>
              ))}
            </ul>
          )}
          {[...(s.table ? [s.table] : []), ...(s.tables || [])].map((t, j) => (
            <DataTable key={`t${j}`} {...t} />
          ))}
          {s.code && <CodeBlock src={s.code} />}
          {s.mermaid && <Diagram src={s.mermaid} />}
          {(s.diagrams || []).map((g, j) => (
            <Diagram key={`g${j}`} {...g} />
          ))}
          {(s.examples || []).map((ex, j) => (
            <div className="example" key={`e${j}`}>
              {ex.title && (
                <div className="example-title">
                  <Fmt text={ex.title} />
                </div>
              )}
              <CodeBlock src={ex.code} lang={ex.lang} />
              {ex.explain && (
                <div className="example-explain">
                  <Fmt text={ex.explain} />
                </div>
              )}
            </div>
          ))}
          {s.pitfalls && s.pitfalls.length > 0 && (
            <div className="pitfalls">
              <b>Sai lầm hay gặp</b>
              <ul>
                {s.pitfalls.map((p, j) => (
                  <li key={j}>
                    <Fmt text={p} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {s.note && (
            <div className="note">
              <b>Lưu ý: </b>
              <Fmt text={s.note} />
            </div>
          )}
        </section>
      ))}
      {d.examTips && d.examTips.length > 0 && (
        <section className="tips">
          <h2>Dễ ra thi / dễ nhầm</h2>
          <ol>
            {d.examTips.map((t, i) => (
              <li key={i}>
                <Fmt text={t} />
              </li>
            ))}
          </ol>
        </section>
      )}
      <div className="done-row">
        <button
          className={'btn' + (done ? '' : ' primary')}
          onClick={() =>
            update((s) => {
              const dn = { ...s.done };
              if (dn[d.id]) delete dn[d.id];
              else dn[d.id] = 1;
              return { ...s, done: dn };
            })
          }
        >
          {done ? '✓ Đã ôn xong (bấm để bỏ)' : 'Đánh dấu đã ôn xong'}
        </button>
        {prev && (
          <Link className="btn" href={`/lecture/${prev}/`}>
            ← Bài {prev}
          </Link>
        )}
        {next && (
          <Link className="btn" href={`/lecture/${next}/`}>
            Bài {next} →
          </Link>
        )}
      </div>
    </div>
  );
}

export function LectureView({ lecture: d }: { lecture: Lecture }) {
  const [tab, setTab] = useState<Tab>('summary');
  const tabs: [Tab, string, number?][] = [
    ['summary', 'Tóm tắt'],
    ['terms', 'Thuật ngữ', (d.terms || []).length],
    ['cards', 'Flashcards'],
    ['quiz', 'Quiz', (d.quiz || []).length],
  ];

  return (
    <div className="page">
      <div className="lec-head">
        <span className="lec-num">Bài {d.id}</span>
        <div>
          <h1>{d.title}</h1>
          {d.tagline && <p>{d.tagline}</p>}
        </div>
      </div>
      <div className="tabs" role="tablist">
        {tabs.map(([k, label, n]) => (
          <button key={k} className="tab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {label}
            {n != null && <span className="count">{n}</span>}
          </button>
        ))}
      </div>
      {tab === 'summary' && <Summary d={d} />}
      {tab === 'terms' && (
        <div className="terms">
          {(d.terms || []).map((t, i) => (
            <div className="term" key={i}>
              <b>
                <Fmt text={t.term} />
              </b>
              <div className="term-def">
                <Fmt text={t.def} />
              </div>
            </div>
          ))}
        </div>
      )}
      {tab === 'cards' && <Cards cards={shuffle(allCards([d.id]))} />}
      {tab === 'quiz' && <Quiz questions={allQuestions([d.id])} lecId={d.id} title={`Bài ${d.id}`} />}
    </div>
  );
}
