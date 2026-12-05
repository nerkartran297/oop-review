'use client';

import Link from 'next/link';
import { allCards, allQuestions, BY_ID, GROUPS, LECTURES, pct } from '../lib/data';
import { useStore } from './StoreProvider';

function Tile({ v, label }: { v: string; label: string }) {
  return (
    <div className="stat">
      <b>{v}</b>
      <span>{label}</span>
    </div>
  );
}

export function Home() {
  const { store } = useStore();
  const doneN = Object.keys(store.done).filter((id) => BY_ID[id]).length;
  const bests = Object.keys(store.best)
    .filter((id) => BY_ID[id])
    .map((id) => pct(store.best[id].score, store.best[id].total));
  const avg = bests.length ? Math.round(bests.reduce((a, b) => a + b, 0) / bests.length) : 0;
  const wrongN = Object.keys(store.wrong).length;

  return (
    <div className="page">
      <div className="hero">
        <h1>Ôn tập Lập trình hướng đối tượng</h1>
        <p>{LECTURES.length} bài giảng IT3101E (Java, UML, GUI, Exception) tóm tắt thành ý chính, thuật ngữ, flashcards và trắc nghiệm.</p>
      </div>
      <div className="stats">
        <Tile v={`${doneN}/${LECTURES.length}`} label="bài đã đánh dấu ôn xong" />
        <Tile v={bests.length ? `${avg}%` : '–'} label={`điểm quiz trung bình (${bests.length} bài)`} />
        <Tile v={String(allQuestions().length)} label="câu trắc nghiệm" />
        <Tile v={String(allCards().length)} label="thuật ngữ / flashcards" />
      </div>
      <div className="bar" role="progressbar" aria-valuenow={pct(doneN, LECTURES.length)} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${pct(doneN, LECTURES.length)}%` }} />
      </div>
      <div className="row" style={{ marginTop: 20 }}>
        <Link className="btn primary" href="/quiz/">
          Quiz tổng hợp
        </Link>
        <Link className="btn" href="/flashcards/">
          Flashcards tất cả
        </Link>
        <Link className="btn" href="/wrong/">
          Ôn câu làm sai ({wrongN})
        </Link>
      </div>
      {GROUPS.map((g) => (
        <section className="group" key={g.name}>
          <h2>{g.name}</h2>
          <div className="lec-grid">
            {g.ids.map((id) => {
              const d = BY_ID[id];
              if (!d) return null;
              const b = store.best[id];
              return (
                <Link className="lec-card" key={id} href={`/lecture/${id}/`}>
                  <span className="num">Bài {id}</span>
                  <span className="t">{d.title}</span>
                  <span className="d">{d.tagline}</span>
                  <span className="foot">
                    {store.done[id] ? <span className="ok">✓ đã ôn</span> : 'chưa ôn'}
                    {` · ${(d.quiz || []).length} câu`}
                    {b ? ` · tốt nhất ${pct(b.score, b.total)}%` : ''}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
