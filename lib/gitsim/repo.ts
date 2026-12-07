// Data model and low-level helpers of the simulated git repository.
import { merge3 } from './diff';

export type Tree = Record<string, string>;
export interface Commit {
  id: string;
  parents: string[];
  msg: string;
  tree: Tree;
  author: string;
  time: number; // unix seconds
}
export type Head = { branch: string } | { detached: string };

/** An operation in progress that stopped on conflicts (MERGE_HEAD, CHERRY_PICK_HEAD, rebase...). */
export interface Seq {
  kind: 'merge' | 'cherry-pick' | 'revert' | 'rebase';
  msg: string;
  theirs?: string;
  theirsLabel?: string;
  // rebase only
  onto?: string;
  todo?: string[];
  branch?: string;
  origHead?: string;
  current?: string;
}

export interface Stash {
  msg: string;
  base: string;
  index: Tree;
  work: Tree;
}

export interface State {
  v: 1;
  objects: Record<string, Commit>; // shared object store: local and remote commits
  branches: Record<string, string>;
  upstream: Record<string, string>; // local branch -> remote branch name
  tracking: Record<string, string>; // remote branch name -> id, shown as origin/<name>
  remote: Record<string, string>; // branches as they really are on the server
  tags: Record<string, string>;
  head: Head;
  index: Tree;
  work: Tree;
  unmerged: string[];
  seq: Seq | null;
  stash: Stash[];
  reflog: { id: string; msg: string }[]; // newest first
  config: Record<string, string>;
  clock: number;
  counter: number;
  prevBranch?: string;
  teammate: number;
}

export const REMOTE_URL = 'https://git.example.com/class/oop-demo.git';
export const ME = 'Student <student@example.com>';
export const MATE = 'Teammate <teammate@example.com>';

// ---------- small helpers ----------

export function setP(t: Tree, p: string, v: string | undefined) {
  if (v === undefined) delete t[p];
  else t[p] = v;
}

export function hashId(input: string): string {
  // two rounds of a 53-bit string hash, stretched to 40 hex chars
  const h = (s: string, seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  };
  return (h(input, 1) + h(input, 2) + h(input, 3)).slice(0, 40);
}

export const short = (id: string) => id.slice(0, 7);

export function headId(st: State): string | undefined {
  return 'branch' in st.head ? st.branches[st.head.branch] : st.head.detached;
}
export function headBranch(st: State): string | undefined {
  return 'branch' in st.head ? st.head.branch : undefined;
}
export function treeOf(st: State, id: string | undefined): Tree {
  return id ? st.objects[id]?.tree || {} : {};
}
export function headTree(st: State): Tree {
  return treeOf(st, headId(st));
}

export function now(st: State): number {
  st.clock = Math.max(st.clock + 60, Math.floor(Date.now() / 1000));
  return st.clock;
}

export function makeCommit(st: State, parents: string[], msg: string, tree: Tree, author = ME, time?: number): string {
  st.counter++;
  const t = time ?? now(st);
  const id = hashId(`${st.counter}|${parents.join(',')}|${msg}|${t}|${JSON.stringify(tree)}`);
  st.objects[id] = { id, parents, msg, tree: { ...tree }, author, time: t };
  return id;
}

/** Move HEAD (the branch it points to, or the detached id) and log it in the reflog. */
export function setHead(st: State, id: string, reflogMsg: string) {
  if ('branch' in st.head) st.branches[st.head.branch] = id;
  else st.head = { detached: id };
  st.reflog.unshift({ id, msg: reflogMsg });
}

export function logRef(st: State, id: string, msg: string) {
  st.reflog.unshift({ id, msg });
}

export function ancestors(st: State, id: string | undefined): Set<string> {
  const seen = new Set<string>();
  const stack = id ? [id] : [];
  while (stack.length) {
    const c = stack.pop()!;
    if (seen.has(c) || !st.objects[c]) continue;
    seen.add(c);
    stack.push(...st.objects[c].parents);
  }
  return seen;
}

export const isAncestor = (st: State, a: string, b: string) => ancestors(st, b).has(a);

/** Best common ancestor: the common ancestor that is not an ancestor of another common one. */
export function mergeBase(st: State, a: string, b: string): string | undefined {
  const A = ancestors(st, a);
  const common = [...ancestors(st, b)].filter((x) => A.has(x));
  const best = common.filter((c) => !common.some((o) => o !== c && isAncestor(st, c, o)));
  best.sort((x, y) => st.objects[y].time - st.objects[x].time);
  return best[0];
}

/** Ids reachable from local refs (what `git log --all` can see on this machine). */
export function localRefs(st: State): Record<string, string[]> {
  const refs: Record<string, string[]> = {};
  const add = (id: string | undefined, name: string) => {
    if (!id) return;
    (refs[id] ||= []).push(name);
  };
  for (const [b, id] of Object.entries(st.branches)) add(id, b);
  for (const [b, id] of Object.entries(st.tracking)) add(id, 'origin/' + b);
  for (const [t, id] of Object.entries(st.tags)) add(id, 'tag: ' + t);
  return refs;
}

export function knownLocally(st: State, id: string): boolean {
  const tips = [...Object.values(st.branches), ...Object.values(st.tracking), ...Object.values(st.tags)];
  const h = headId(st);
  if (h) tips.push(h);
  return tips.some((t) => ancestors(st, t).has(id));
}

/** Resolve a revision: HEAD, branch, origin/x, tag, hash prefix, with ~n and ^ suffixes. */
export function resolve(st: State, rev: string): string | undefined {
  const m = /^(.*?)((?:[~^]\d*)*)$/.exec(rev);
  if (!m) return undefined;
  let base = m[1];
  const suffix = m[2];
  let id: string | undefined;
  if (base === '' && suffix) base = 'HEAD';
  if (base === 'HEAD' || base === '@') id = headId(st);
  else if (/^HEAD@\{(\d+)\}$/.test(base)) id = st.reflog[Number(/\d+/.exec(base)![0])]?.id;
  else if (st.branches[base]) id = st.branches[base];
  else if (base.startsWith('origin/') && st.tracking[base.slice(7)]) id = st.tracking[base.slice(7)];
  else if (base.startsWith('refs/heads/') && st.branches[base.slice(11)]) id = st.branches[base.slice(11)];
  else if (st.tags[base]) id = st.tags[base];
  else if (/^stash@\{(\d+)\}$/.test(base)) id = undefined;
  else if (/^[0-9a-f]{4,40}$/.test(base)) {
    const hits = Object.keys(st.objects).filter((k) => k.startsWith(base) && knownLocally(st, k));
    if (hits.length === 1) id = hits[0];
  }
  if (!id) return undefined;
  for (const s of suffix.match(/[~^]\d*/g) || []) {
    const n = s.length > 1 ? Number(s.slice(1)) : 1;
    if (s[0] === '~') {
      for (let k = 0; k < n && id; k++) id = st.objects[id!]?.parents[0];
    } else if (n === 0) {
      /* ^0 is the commit itself */
    } else id = st.objects[id!]?.parents[n - 1];
    if (!id) return undefined;
  }
  return id;
}

// ---------- .gitignore ----------

export function ignoreRules(st: State): RegExp[] {
  const src = st.work['.gitignore'] ?? '';
  return src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((pat) => {
      const dir = pat.endsWith('/');
      const p = pat.replace(/\/$/, '').replace(/^\//, '');
      const rx = p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*').replace(/\?/g, '[^/]');
      const anchored = pat.includes('/') && !pat.endsWith('/') ? `^${rx}` : `(^|/)${rx}`;
      return new RegExp(dir ? `${anchored}/` : `${anchored}(/|$)`);
    });
}

export function isIgnored(st: State, path: string, rules = ignoreRules(st)): boolean {
  return rules.some((r) => r.test(path));
}

// ---------- pathspecs ----------

export function matchSpec(spec: string, path: string): boolean {
  const s = spec.replace(/^\.\//, '');
  if (s === '.' || s === '' || s === ':/' || s === '*') return true;
  if (s.includes('*') || s.includes('?')) {
    const rx = s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp(`^${rx}$`).test(path) || new RegExp(`(^|/)${rx}$`).test(path);
  }
  const d = s.replace(/\/$/, '');
  return path === d || path.startsWith(d + '/');
}

// ---------- moving between trees ----------

export type MoveProblem = { overwritten: string[]; untracked: string[] };

/**
 * Change the checked-out tree from `from` to `to` (switch, checkout, merge fast-forward).
 * Local changes are carried over when the file is the same in both trees, like git does.
 * Returns the paths that block the move, or null when it was applied.
 */
export function moveTree(st: State, from: Tree, to: Tree): MoveProblem | null {
  const paths = new Set([...Object.keys(from), ...Object.keys(to)]);
  const bad: MoveProblem = { overwritten: [], untracked: [] };
  for (const p of paths) {
    if (from[p] === to[p]) continue;
    if (st.index[p] === to[p] && st.work[p] === to[p]) continue;
    if (from[p] === undefined && st.index[p] === undefined && st.work[p] !== undefined) bad.untracked.push(p);
    else if (st.index[p] !== from[p] || st.work[p] !== st.index[p]) bad.overwritten.push(p);
  }
  if (bad.overwritten.length || bad.untracked.length) return bad;
  for (const p of paths) {
    if (from[p] === to[p]) continue;
    setP(st.index, p, to[p]);
    setP(st.work, p, to[p]);
  }
  return null;
}

/** Make index and work tree match `tree` exactly for tracked files (reset --hard). Untracked files stay. */
export function hardReset(st: State, tree: Tree) {
  const tracked = new Set([...Object.keys(st.index), ...Object.keys(headTree(st))]);
  for (const p of tracked) {
    if (!(p in tree)) {
      delete st.index[p];
      delete st.work[p];
    }
  }
  for (const [p, v] of Object.entries(tree)) {
    st.index[p] = v;
    st.work[p] = v;
  }
  st.unmerged = [];
}

export type TreeMerge = { tree: Tree; conflicts: string[]; notes: string[] };

/** Three-way merge of whole trees. Conflicting files get conflict markers in `tree`. */
export function mergeTrees(base: Tree, ours: Tree, theirs: Tree, oursLabel: string, theirsLabel: string): TreeMerge {
  const tree: Tree = {};
  const conflicts: string[] = [];
  const notes: string[] = [];
  const paths = [...new Set([...Object.keys(base), ...Object.keys(ours), ...Object.keys(theirs)])].sort();
  for (const p of paths) {
    const b = base[p];
    const o = ours[p];
    const t = theirs[p];
    let r: string | undefined;
    if (o === t) r = o;
    else if (t === b) r = o;
    else if (o === b) r = t;
    else if (o === undefined || t === undefined) {
      r = o ?? t;
      conflicts.push(p);
      notes.push(`CONFLICT (modify/delete): ${p} deleted in ${o === undefined ? oursLabel : theirsLabel} and modified in ${o === undefined ? theirsLabel : oursLabel}.`);
    } else {
      const m = merge3(b, o, t, oursLabel, theirsLabel);
      r = m.text;
      notes.push(`Auto-merging ${p}`);
      if (m.conflict) {
        conflicts.push(p);
        notes.push(`CONFLICT (${b === undefined ? 'add/add' : 'content'}): Merge conflict in ${p}`);
      }
    }
    if (r !== undefined) tree[p] = r;
  }
  return { tree, conflicts, notes };
}

/** Paths a merge result would touch that have local changes (git refuses to merge then). */
export function dirtyFor(st: State, ours: Tree, result: Tree, conflicts: string[]): MoveProblem {
  const bad: MoveProblem = { overwritten: [], untracked: [] };
  const paths = new Set([...Object.keys(ours), ...Object.keys(result)]);
  for (const p of paths) {
    if (ours[p] === result[p] && !conflicts.includes(p)) continue;
    if (ours[p] === undefined && st.index[p] === undefined && st.work[p] !== undefined && st.work[p] !== result[p]) bad.untracked.push(p);
    else if (st.index[p] !== ours[p] || st.work[p] !== st.index[p]) bad.overwritten.push(p);
  }
  return bad;
}
