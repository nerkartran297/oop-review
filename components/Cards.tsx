'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pct, shuffle, type Card } from '../lib/data';
import { Fmt } from './Rich';

export function Cards({ cards }: { cards: Card[] }) {
  const [deck, setDeck] = useState(cards);
  const [known, setKnown] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const total = cards.length;
  const cardRef = useRef<HTMLButtonElement>(null);
  const [minH, setMinH] = useState(260);

  const flip = () => setFlipped((f) => !f);
  const again = () => {
    setDeck((d) => [...d.slice(1), d[0]]);
    setFlipped(false);
  };
  const gotIt = () => {
    setDeck((d) => d.slice(1));
    setKnown((k) => k + 1);
    setFlipped(false);
  };

  useLayoutEffect(() => {
    const f = cardRef.current;
    if (!f) return;
    const h = Math.max(260, ...Array.from(f.querySelectorAll<HTMLElement>('.face')).map((x) => x.scrollHeight));
    setMinH(h);
  }, [deck]);

  useEffect(() => {
    if (!deck.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') {
        e.preventDefault();
        flip();
      } else if (e.key === 'ArrowRight') again();
      else if (e.key === 'ArrowLeft' || e.key === 'Enter') {
        e.preventDefault();
        gotIt();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [deck]);

  if (!total) return <p className="muted">Chưa có thuật ngữ nào để học.</p>;

  if (!deck.length) {
    return (
      <div className="card">
        <h2>Xong bộ flashcards</h2>
        <p className="muted">
          Bạn đã nhớ {known}/{total} thẻ.
        </p>
        <div className="row">
          <button
            className="btn primary"
            onClick={() => {
              setDeck(shuffle(cards));
              setKnown(0);
              setFlipped(false);
            }}
          >
            Học lại
          </button>
        </div>
      </div>
    );
  }

  const c = deck[0];
  return (
    <div>
      <div className="cards-meta">
        <span className="muted">
          Còn {deck.length} thẻ · đã nhớ {known}/{total}
        </span>
        <span className="muted">Phím: Space = lật, ← hoặc Enter = đã nhớ, → = chưa nhớ</span>
      </div>
      <div className="bar" style={{ marginBottom: 14 }}>
        <i style={{ width: `${pct(known, total)}%` }} />
      </div>
      <div className="flip">
        <button ref={cardRef} className={'flip-card' + (flipped ? ' flipped' : '')} style={{ minHeight: minH }} aria-label="Lật thẻ" onClick={flip}>
          <div className="face front">
            <span className="eyebrow">Thuật ngữ · bài {c.lecId}</span>
            <div className="big">
              <Fmt text={c.term} />
            </div>
          </div>
          <div className="face back">
            <span className="eyebrow">Định nghĩa</span>
            <div className="def">
              <Fmt text={c.def} />
            </div>
          </div>
        </button>
      </div>
      <div className="cards-actions">
        <button className="btn" onClick={again}>
          Chưa nhớ
        </button>
        <button className="btn primary" onClick={gotIt}>
          Đã nhớ
        </button>
        <button
          className="btn"
          onClick={() => {
            setDeck(shuffle(deck));
            setFlipped(false);
          }}
        >
          Trộn lại
        </button>
      </div>
    </div>
  );
}
