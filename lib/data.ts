import l00 from '../data/00.json';
import l01 from '../data/01.json';
import l021 from '../data/02-1.json';
import l022 from '../data/02-2.json';
import l03 from '../data/03.json';
import l04 from '../data/04.json';
import l05 from '../data/05.json';
import l06 from '../data/06.json';
import l07 from '../data/07.json';
import l08 from '../data/08.json';
import l09 from '../data/09.json';
import l10 from '../data/10.json';
import l11 from '../data/11.json';
import l12 from '../data/12.json';
import l13 from '../data/13.json';
import l14 from '../data/14.json';

export type DiagramSpec = { title?: string; src: string; caption?: string };
export type TableSpec = { title?: string; head: string[]; rows: string[][] };
export type Example = { title?: string; code: string; lang?: string; explain?: string };
export type Section = {
  heading: string;
  points?: string[];
  table?: TableSpec;
  tables?: TableSpec[];
  code?: string;
  mermaid?: string;
  diagrams?: DiagramSpec[];
  examples?: Example[];
  pitfalls?: string[];
  note?: string;
};
export type Term = { term: string; def: string };
export type QuizQ = { q: string; options: string[]; answer: number; explain?: string };
export type Lecture = {
  id: string;
  title: string;
  tagline?: string;
  summary?: string;
  sections?: Section[];
  terms?: Term[];
  examTips?: string[];
  quiz?: QuizQ[];
};
export type QuizItem = QuizQ & { lecId: string; key: string };
export type Card = Term & { lecId: string };

export const LECTURES = [l00, l01, l021, l022, l03, l04, l05, l06, l07, l08, l09, l10, l11, l12, l13, l14] as unknown as Lecture[];
export const BY_ID: Record<string, Lecture> = Object.fromEntries(LECTURES.map((l) => [l.id, l]));
export const ORDER = LECTURES.map((l) => l.id);

export const GROUPS = [
  { name: 'Nhập môn', ids: ['00', '01', '02-1', '02-2'] },
  { name: 'Mô hình hoá UML', ids: ['03', '13', '14'] },
  { name: 'Xây dựng class', ids: ['04', '05', '06'] },
  { name: 'Kế thừa và đa hình', ids: ['07', '08', '09'] },
  { name: 'GUI và ngoại lệ', ids: ['10', '11', '12'] },
];

export function allQuestions(ids: string[] = ORDER): QuizItem[] {
  const out: QuizItem[] = [];
  ids.forEach((id) => {
    const d = BY_ID[id];
    if (!d) return;
    (d.quiz || []).forEach((q, i) => out.push({ ...q, lecId: id, key: `${id}:${i}` }));
  });
  return out;
}

export function allCards(ids: string[] = ORDER): Card[] {
  const out: Card[] = [];
  ids.forEach((id) => {
    const d = BY_ID[id];
    if (!d) return;
    (d.terms || []).forEach((t) => out.push({ ...t, lecId: id }));
  });
  return out;
}

export function shuffle<T>(a: T[]): T[] {
  const r = a.slice();
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
