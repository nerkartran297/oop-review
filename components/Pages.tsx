'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { allCards, allQuestions, BY_ID, LECTURES, ORDER, shuffle, type QuizItem } from '../lib/data';
import { Cards } from './Cards';
import { Quiz } from './Quiz';
import { useStore } from './StoreProvider';

/** Quiz and flashcards shuffle with Math.random, so render them only after mount. */
function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}

export function QuizAllPage() {
  const mounted = useMounted();
  const [sel, setSel] = useState<Set<string>>(new Set(ORDER));
  const [count, setCount] = useState(20);
  const [run, setRun] = useState<QuizItem[] | null>(null);
  const available = useMemo(() => allQuestions(Array.from(sel)).length, [sel]);

  if (!mounted) return <div className="page" />;
  if (run) {
    return (
      <div className="page">
        <Quiz questions={run} showLec title="Quiz tổng hợp" onAgain={() => setRun(null)} againLabel="Chọn bài khác" />
      </div>
    );
  }
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const start = () => {
    const qs = shuffle(allQuestions(Array.from(sel)));
    setRun(count > 0 ? qs.slice(0, count) : qs);
    window.scrollTo(0, 0);
  };

  return (
    <div className="page">
      <h1>Quiz tổng hợp</h1>
      <p className="muted">Chọn các bài muốn trộn câu hỏi. Mỗi lần làm sẽ ra bộ câu khác nhau.</p>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => setSel(new Set(ORDER))}>
          Chọn tất cả
        </button>
        <button className="btn" onClick={() => setSel(new Set())}>
          Bỏ chọn hết
        </button>
      </div>
      <div className="chips">
        {ORDER.map((id) => (
          <button key={id} className="chip" aria-pressed={sel.has(id)} title={BY_ID[id].title} onClick={() => toggle(id)}>
            {id}
          </button>
        ))}
      </div>
      <div className="row" style={{ alignItems: 'center' }}>
        <label htmlFor="qcount">Số câu:</label>
        <select id="qcount" value={count} onChange={(e) => setCount(Number(e.target.value))}>
          {[10, 20, 30, 50, 0].map((n) => (
            <option key={n} value={n}>
              {n === 0 ? 'Tất cả' : n}
            </option>
          ))}
        </select>
        <button className="btn primary" disabled={sel.size === 0} onClick={start}>
          Bắt đầu
        </button>
      </div>
      <p className="muted">
        Đang chọn {sel.size} bài, {available} câu có sẵn.
      </p>
    </div>
  );
}

export function WrongPage() {
  const { store, ready } = useStore();
  const [qs, setQs] = useState<QuizItem[] | null>(null);

  // Snapshot once the stored progress has loaded, so answering a question does not reshuffle the list.
  useEffect(() => {
    if (!ready || qs !== null) return;
    const out: QuizItem[] = [];
    Object.keys(store.wrong).forEach((k) => {
      const [id, n] = k.split(':');
      const q = BY_ID[id]?.quiz?.[Number(n)];
      if (q) out.push({ ...q, lecId: id, key: k });
    });
    setQs(shuffle(out));
  }, [ready, qs, store.wrong]);

  return (
    <div className="page">
      <h1>Ôn câu làm sai</h1>
      {qs === null ? null : qs.length === 0 ? (
        <>
          <p className="muted">Chưa có câu sai nào. Làm quiz của một bài hoặc quiz tổng hợp, câu nào sai sẽ được lưu ở đây. Làm đúng lại thì câu đó tự bị gỡ.</p>
          <Link className="btn primary" href="/quiz/">
            Làm quiz tổng hợp
          </Link>
        </>
      ) : (
        <>
          <p className="muted">{qs.length} câu đang cần ôn. Trả lời đúng một câu sẽ gỡ nó khỏi danh sách.</p>
          <Quiz questions={qs} showLec title="Ôn câu sai" />
        </>
      )}
    </div>
  );
}

export function CardsAllPage() {
  const mounted = useMounted();
  const cards = useMemo(() => (mounted ? shuffle(allCards()) : []), [mounted]);
  return (
    <div className="page">
      <h1>Flashcards tất cả</h1>
      <p className="muted">Toàn bộ thuật ngữ của {LECTURES.length} bài, xáo trộn.</p>
      {mounted && <Cards cards={cards} />}
    </div>
  );
}

type Hit = { id: string; where: string; text: string };

function buildIndex(): Hit[] {
  const out: Hit[] = [];
  LECTURES.forEach((d) => {
    out.push({ id: d.id, where: `Bài ${d.id} · ${d.title}`, text: `${d.tagline || ''} ${d.summary || ''}` });
    (d.terms || []).forEach((t) => out.push({ id: d.id, where: `Bài ${d.id} · thuật ngữ`, text: `${t.term}: ${t.def}` }));
    (d.sections || []).forEach((s) => {
      (s.points || []).forEach((p) => out.push({ id: d.id, where: `Bài ${d.id} · ${s.heading}`, text: p }));
      if (s.note) out.push({ id: d.id, where: `Bài ${d.id} · ${s.heading}`, text: s.note });
    });
    (d.examTips || []).forEach((t) => out.push({ id: d.id, where: `Bài ${d.id} · mẹo thi`, text: t }));
  });
  return out;
}

function Highlight({ text, q }: { text: string; q: string }) {
  const low = text.toLowerCase();
  const ql = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let pos = 0;
  let at: number;
  let k = 0;
  while ((at = low.indexOf(ql, pos)) !== -1) {
    parts.push(text.slice(pos, at), <mark key={k++}>{text.slice(at, at + q.length)}</mark>);
    pos = at + q.length;
  }
  parts.push(text.slice(pos));
  return <>{parts}</>;
}

export function SearchPage() {
  const q = (useSearchParams().get('q') || '').trim();
  const index = useMemo(buildIndex, []);
  const hits = useMemo(() => (q ? index.filter((h) => h.text.toLowerCase().includes(q.toLowerCase())) : []), [index, q]);
  return (
    <div className="page">
      <h1>Kết quả cho “{q}”</h1>
      <p className="muted">
        {hits.length} kết quả{hits.length > 40 ? ' (hiện 40 đầu)' : ''}
      </p>
      {hits.slice(0, 40).map((h, i) => (
        <Link className="hit" key={i} href={`/lecture/${h.id}/`}>
          <div className="where">{h.where}</div>
          <div>
            <Highlight text={h.text} q={q} />
          </div>
        </Link>
      ))}
    </div>
  );
}
