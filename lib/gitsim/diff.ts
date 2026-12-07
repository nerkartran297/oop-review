// Line-based diff, unified diff output and diff3 merge for the git sandbox.

export function toLines(s: string | undefined): string[] {
  if (!s) return [];
  return s.replace(/\n$/, '').split('\n');
}

export function fromLines(l: string[]): string {
  return l.length ? l.join('\n') + '\n' : '';
}

type Op = { t: '=' | '-' | '+'; a: number; b: number; line: string };

/** Edit script turning a into b (LCS). Files in the sandbox are small, O(n*m) is fine. */
export function editScript(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: '=', a: i, b: j, line: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ t: '-', a: i, b: j, line: a[i] });
      i++;
    } else {
      ops.push({ t: '+', a: i, b: j, line: b[j] });
      j++;
    }
  }
  while (i < n) ops.push({ t: '-', a: i, b: j, line: a[i++] });
  while (j < m) ops.push({ t: '+', a: i, b: j, line: b[j++] });
  return ops;
}

/** A change replacing base lines [s, e) with `lines`. s === e means a pure insertion. */
export type Hunk = { s: number; e: number; lines: string[] };

export function hunks(a: string[], b: string[]): Hunk[] {
  const out: Hunk[] = [];
  let cur: Hunk | null = null;
  for (const op of editScript(a, b)) {
    if (op.t === '=') {
      cur = null;
      continue;
    }
    if (!cur) {
      cur = { s: op.a, e: op.a, lines: [] };
      out.push(cur);
    }
    if (op.t === '-') cur.e = op.a + 1;
    else cur.lines.push(op.line);
  }
  return out;
}

export type DiffLine = { kind: 'hunk' | 'ctx' | 'del' | 'add'; text: string };

/** Unified diff body (no file header) with 3 lines of context. */
export function unified(aText: string | undefined, bText: string | undefined, ctx = 3): DiffLine[] {
  const a = toLines(aText);
  const b = toLines(bText);
  const ops = editScript(a, b);
  const changed = ops.map((o) => o.t !== '=');
  const out: DiffLine[] = [];
  let k = 0;
  while (k < ops.length) {
    if (!changed[k]) {
      k++;
      continue;
    }
    let start = Math.max(0, k - ctx);
    let end = k;
    // extend while changes are within 2*ctx of each other
    while (end < ops.length) {
      if (changed[end]) {
        end++;
        continue;
      }
      let next = end;
      while (next < ops.length && !changed[next]) next++;
      if (next < ops.length && next - end <= ctx * 2) end = next;
      else {
        end = Math.min(ops.length, end + ctx);
        break;
      }
    }
    const slice = ops.slice(start, end);
    const aStart = slice[0].a;
    const bStart = slice[0].b;
    const aLen = slice.filter((o) => o.t !== '+').length;
    const bLen = slice.filter((o) => o.t !== '-').length;
    out.push({ kind: 'hunk', text: `@@ -${aLen ? aStart + 1 : aStart},${aLen} +${bLen ? bStart + 1 : bStart},${bLen} @@` });
    for (const o of slice) out.push({ kind: o.t === '=' ? 'ctx' : o.t === '-' ? 'del' : 'add', text: (o.t === '=' ? ' ' : o.t) + o.line });
    k = end;
    start = end;
  }
  return out;
}

export function countChanges(aText: string | undefined, bText: string | undefined) {
  let add = 0;
  let del = 0;
  for (const o of editScript(toLines(aText), toLines(bText))) {
    if (o.t === '+') add++;
    else if (o.t === '-') del++;
  }
  return { add, del };
}

/**
 * Three-way merge of one file, line by line (like git's default merge).
 * Changes that overlap or touch on both sides are a conflict and get conflict markers.
 */
export function merge3(
  baseText: string | undefined,
  oursText: string | undefined,
  theirsText: string | undefined,
  oursLabel: string,
  theirsLabel: string
): { text: string; conflict: boolean } {
  const base = toLines(baseText);
  const ho = hunks(base, toLines(oursText)).map((h) => ({ ...h, side: 'o' as const }));
  const ht = hunks(base, toLines(theirsText)).map((h) => ({ ...h, side: 't' as const }));
  const all = [...ho, ...ht].sort((x, y) => x.s - y.s || x.e - y.e);
  const out: string[] = [];
  let pos = 0;
  let conflict = false;
  let i = 0;
  while (i < all.length) {
    const group = [all[i]];
    let gs = all[i].s;
    let ge = all[i].e;
    i++;
    while (i < all.length && all[i].s <= ge) {
      group.push(all[i]);
      ge = Math.max(ge, all[i].e);
      i++;
    }
    gs = Math.min(...group.map((h) => h.s));
    out.push(...base.slice(pos, gs));
    const apply = (side: 'o' | 't') => {
      const hs = group.filter((h) => h.side === side);
      const res: string[] = [];
      let p = gs;
      for (const h of hs) {
        res.push(...base.slice(p, h.s), ...h.lines);
        p = h.e;
      }
      res.push(...base.slice(p, ge));
      return res;
    };
    const sides = new Set(group.map((h) => h.side));
    if (sides.size === 1) out.push(...apply(group[0].side));
    else {
      const o = apply('o');
      const t = apply('t');
      if (o.join('\n') === t.join('\n')) out.push(...o);
      else {
        conflict = true;
        out.push(`<<<<<<< ${oursLabel}`, ...o, '=======', ...t, `>>>>>>> ${theirsLabel}`);
      }
    }
    pos = ge;
  }
  out.push(...base.slice(pos));
  return { text: fromLines(out), conflict };
}
