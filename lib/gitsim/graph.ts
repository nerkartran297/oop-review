// Lane layout for a commit graph, shared by the SVG graph and `git log --graph`.
import { ancestors, headId, type State } from './repo';

export type GraphRow = {
  id: string;
  lane: number;
  before: (string | null)[]; // lanes expected before this row is drawn
  after: (string | null)[];
  edges: { to: string; lane: number }[]; // lane the edge to each parent travels in
  merged: number[]; // other lanes that end in this commit
};

/** Commits reachable from `tips`, newest first (parents always after children). */
export function reachable(st: State, tips: (string | undefined)[]): string[] {
  const all = new Set<string>();
  for (const t of tips) for (const a of ancestors(st, t)) all.add(a);
  return [...all].sort((a, b) => st.objects[b].time - st.objects[a].time || (a < b ? -1 : 1));
}

export function allTips(st: State): string[] {
  const tips = [...Object.values(st.branches), ...Object.values(st.tracking), ...Object.values(st.tags)];
  const h = headId(st);
  if (h) tips.push(h);
  return tips;
}

export function layout(st: State, ids: string[]): { rows: GraphRow[]; lanes: number } {
  const lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  let max = 1;
  const free = (avoid: number) => {
    const k = lanes.findIndex((l, i) => l === null && i !== avoid);
    if (k >= 0) return k;
    lanes.push(null);
    return lanes.length - 1;
  };
  for (const id of ids) {
    let lane = lanes.indexOf(id);
    if (lane < 0) lane = free(-1);
    const merged: number[] = [];
    lanes.forEach((l, i) => {
      if (l === id && i !== lane) {
        merged.push(i);
        lanes[i] = null;
      }
    });
    const before = lanes.slice();
    before[lane] = id;
    for (const m of merged) before[m] = id;
    const parents = st.objects[id].parents;
    const edges: { to: string; lane: number }[] = [];
    lanes[lane] = parents[0] ?? null;
    if (parents[0]) edges.push({ to: parents[0], lane });
    for (const p of parents.slice(1)) {
      let k = lanes.indexOf(p);
      if (k < 0) {
        k = free(lane);
        lanes[k] = p;
      }
      edges.push({ to: p, lane: k });
    }
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    max = Math.max(max, before.length, lanes.length);
    rows.push({ id, lane, before, after: lanes.slice(), edges, merged });
  }
  return { rows, lanes: max };
}

/** Text prefixes for `git log --graph`: the commit line and the lines below it. */
export function asciiGraph(rows: GraphRow[]): { first: string; rest: string }[] {
  return rows.map((r) => {
    const w = Math.max(r.before.length, r.after.length);
    let first = '';
    let rest = '';
    for (let i = 0; i < w; i++) {
      first += (i === r.lane ? '*' : r.before[i] && !r.merged.includes(i) ? '|' : r.merged.includes(i) ? '/' : ' ') + ' ';
      rest += (r.after[i] ? '|' : ' ') + ' ';
    }
    return { first, rest: rest.replace(/\s+$/, '') + ' ' };
  });
}
