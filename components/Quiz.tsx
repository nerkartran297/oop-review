'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { pct, shuffle, type QuizItem } from '../lib/data';
import { useStore } from './StoreProvider';
import { Fmt } from './Rich';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

type Props = {
  questions: QuizItem[];
  lecId?: string;
  title?: string;
  showLec?: boolean;
  onAgain?: () => void;
  againLabel?: string;
};

export function Quiz({ questions: initial, lecId, title, showLec, onAgain, againLabel }: Props) {
  const { update } = useStore();
  const [questions, setQuestions] = useState(initial);
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [wrongList, setWrongList] = useState<{ q: QuizItem; picked: number }[]>([]);
  const [finished, setFinished] = useState(false);

  const q = questions[i];

  const choose = useCallback(
    (k: number) => {
      if (picked !== null || !q) return;
      setPicked(k);
      const ok = k === q.answer;
      if (ok) setScore((s) => s + 1);
      else setWrongList((w) => [...w, { q, picked: k }]);
      update((s) => {
        const wrong = { ...s.wrong };
        if (ok) delete wrong[q.key];
        else wrong[q.key] = 1;
        return { ...s, wrong };
      });
    },
    [picked, q, update]
  );

  const next = useCallback(() => {
    if (i < questions.length - 1) {
      setI(i + 1);
      setPicked(null);
      return;
    }
    if (lecId) {
      update((s) => {
        const b = s.best[lecId];
        if (b && pct(score, questions.length) < pct(b.score, b.total)) return s;
        return { ...s, best: { ...s.best, [lecId]: { score, total: questions.length } } };
      });
    }
    setFinished(true);
    window.scrollTo(0, 0);
  }, [i, questions.length, lecId, score, update]);

  useEffect(() => {
    if (finished || !q) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const n = ['1', '2', '3', '4', '5', '6'].indexOf(e.key);
      const idx = n >= 0 ? n : LETTERS.indexOf(e.key.toUpperCase());
      if (picked === null && idx >= 0 && idx < q.options.length) choose(idx);
      else if (picked !== null && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight')) {
        e.preventDefault();
        next();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [finished, q, picked, choose, next]);

  if (!questions.length) return <p className="muted">Chưa có câu hỏi nào.</p>;

  if (finished) {
    const p = pct(score, questions.length);
    return (
      <div>
        <div className="card">
          <span className="eyebrow">{title || 'Kết quả'}</span>
          <div className="score-big">
            {score}/{questions.length}
          </div>
          <p className="muted">
            {p}% · {p >= 80 ? 'Rất tốt, vẫn nên xem lại các câu sai.' : p >= 50 ? 'Tạm ổn, đọc lại phần tóm tắt của các câu sai.' : 'Cần ôn lại bài này.'}
          </p>
          <div className="row">
            <button
              className="btn primary"
              onClick={() => {
                setQuestions(shuffle(questions));
                setI(0);
                setScore(0);
                setPicked(null);
                setWrongList([]);
                setFinished(false);
              }}
            >
              Làm lại
            </button>
            {onAgain && (
              <button className="btn" onClick={onAgain}>
                {againLabel || 'Bộ câu hỏi khác'}
              </button>
            )}
            {lecId && (
              <Link className="btn" href={`/lecture/${lecId}/`}>
                Xem lại tóm tắt
              </Link>
            )}
          </div>
        </div>
        {wrongList.length ? <h2 style={{ marginTop: 28 }}>Các câu làm sai ({wrongList.length})</h2> : <p style={{ marginTop: 20 }}>Không sai câu nào.</p>}
        {wrongList.map((w) => (
          <div className="review-item" key={w.q.key}>
            <div className="q">
              <Fmt text={w.q.q} />
            </div>
            <div className="rv-line">
              <b>Bạn chọn: </b>
              <Fmt text={w.q.options[w.picked]} />
            </div>
            <div className="rv-line">
              <b>Đúng: </b>
              <Fmt text={w.q.options[w.q.answer]} />
            </div>
            <div className="rv-line muted">
              <Fmt text={w.q.explain} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  const ok = picked === q.answer;
  return (
    <div>
      <div className="q-top">
        <span>
          Câu {i + 1}/{questions.length}
          {showLec ? ` · bài ${q.lecId}` : ''}
        </span>
        <span>Đúng: {score}</span>
      </div>
      <div className="bar">
        <i style={{ width: `${pct(i, questions.length)}%` }} />
      </div>
      <div className="q-text">
        <Fmt text={q.q} />
      </div>
      <div className="q-opts">
        {q.options.map((o, k) => (
          <button
            key={k}
            className={'opt' + (picked !== null ? (k === q.answer ? ' right' : k === picked ? ' wrong' : '') : '')}
            disabled={picked !== null}
            onClick={() => choose(k)}
          >
            <span className="k">{LETTERS[k]}</span>
            <div className="opt-body">
              <Fmt text={o} />
            </div>
          </button>
        ))}
      </div>
      {picked !== null && (
        <>
          <div className="explain">
            <b className={ok ? 'r' : 'w'}>{ok ? 'Đúng. ' : `Sai. Đáp án đúng là ${LETTERS[q.answer]}. `}</b>
            <Fmt text={q.explain} />
          </div>
          <button className="btn primary" style={{ marginTop: 16 }} onClick={next} autoFocus>
            {i === questions.length - 1 ? 'Xem kết quả' : 'Câu tiếp theo →'}
          </button>
        </>
      )}
    </div>
  );
}
