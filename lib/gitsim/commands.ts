// Shell and git commands of the sandbox. Pure: run() takes a state and returns a new one plus output.
import { countChanges, merge3, unified } from './diff';
import { allTips, asciiGraph, layout, reachable } from './graph';
import {
  MATE,
  REMOTE_URL,
  ancestors,
  dirtyFor,
  hardReset,
  hashId,
  headBranch,
  headId,
  headTree,
  ignoreRules,
  isAncestor,
  isIgnored,
  knownLocally,
  localRefs,
  logRef,
  makeCommit,
  matchSpec,
  mergeBase,
  mergeTrees,
  moveTree,
  resolve,
  setHead,
  setP,
  short,
  treeOf,
  type MoveProblem,
  type State,
  type Tree,
} from './repo';

// ---------- output ----------

export type Color = 'red' | 'green' | 'yellow' | 'cyan' | 'blue' | 'magenta' | 'dim' | 'bold' | 'tip' | 'err' | 'cmd';
export type Seg = { t: string; c?: Color };
export type Line = Seg[];
export interface Result {
  state: State;
  out: Line[];
  events: string[];
  open?: string;
  clear?: boolean;
  ok: boolean;
}

class Fail extends Error {}

class Ctx {
  out: Line[] = [];
  events: string[] = [];
  open?: string;
  clear = false;
  constructor(public st: State) {}
  p(t = '', c?: Color) {
    for (const l of t.split('\n')) this.out.push([{ t: l, c }]);
  }
  segs(...s: Seg[]) {
    this.out.push(s);
  }
  /** Vietnamese teaching note, shown in a distinct colour below git's own output. */
  tip(t: string) {
    for (const l of t.split('\n')) this.out.push([{ t: '» ' + l, c: 'tip' }]);
  }
  fail(t: string, c: Color = 'err'): never {
    this.p(t, c);
    throw new Fail(t);
  }
  ev(e: string) {
    this.events.push(e);
  }
}

// ---------- args ----------

type Parsed = { f: Record<string, string[]>; pos: string[]; after: string[] };

/**
 * Parse git style options. `valued` lists flags taking a value (short or long),
 * `alias` maps long names to the canonical flag. Unknown flags fail unless listed in `known`.
 */
function parse(c: Ctx, args: string[], known: string[], valued: string[] = [], alias: Record<string, string> = {}): Parsed {
  const f: Record<string, string[]> = {};
  const pos: string[] = [];
  const after: string[] = [];
  const add = (k: string, v = '') => {
    const key = alias[k] || k;
    if (!known.includes(key) && !valued.includes(key)) c.fail(`error: unknown option \`${k.replace(/^-+/, '')}'\n» Sandbox chưa hỗ trợ tuỳ chọn này. Gõ \`help\` để xem các lệnh được hỗ trợ.`);
    (f[key] ||= []).push(v);
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      after.push(...args.slice(i + 1));
      break;
    }
    if (/^-\d+$/.test(a) && valued.includes('-n')) {
      add('-n', a.slice(1));
      continue;
    }
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      const k = eq > 0 ? a.slice(0, eq) : a;
      const key = alias[k] || k;
      if (eq > 0) add(k, a.slice(eq + 1));
      else if (valued.includes(key)) {
        if (i + 1 >= args.length) c.fail(`error: option \`${k.slice(2)}' requires a value`);
        add(k, args[++i]);
      } else add(k);
      continue;
    }
    if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const k = '-' + a[j];
        const key = alias[k] || k;
        if (valued.includes(key)) {
          const rest = a.slice(j + 1);
          if (rest) add(k, rest);
          else {
            if (i + 1 >= args.length) c.fail(`error: switch \`${a[j]}' requires a value`);
            add(k, args[++i]);
          }
          break;
        }
        add(k);
      }
      continue;
    }
    pos.push(a);
  }
  return { f, pos, after };
}

const has = (p: Parsed, ...k: string[]) => k.some((x) => x in p.f);
const val = (p: Parsed, k: string) => p.f[k]?.[p.f[k].length - 1];

// ---------- status ----------

type FileState = { staged?: string; unstaged?: string; untracked?: boolean; ignored?: boolean; unmerged?: boolean };

export function fileStates(st: State): Record<string, FileState> {
  const H = headTree(st);
  const rules = ignoreRules(st);
  const out: Record<string, FileState> = {};
  const paths = new Set([...Object.keys(H), ...Object.keys(st.index), ...Object.keys(st.work)]);
  for (const p of paths) {
    const s: FileState = {};
    const h = H[p];
    const i = st.index[p];
    const w = st.work[p];
    if (st.unmerged.includes(p)) s.unmerged = true;
    else {
      if (i !== h) s.staged = h === undefined ? 'new file' : i === undefined ? 'deleted' : 'modified';
      if (i !== undefined && w !== i) s.unstaged = w === undefined ? 'deleted' : 'modified';
      if (i === undefined && w !== undefined) {
        if (isIgnored(st, p, rules)) s.ignored = true;
        else s.untracked = true;
      }
    }
    out[p] = s;
  }
  return out;
}

/** Two-letter code like `git status -s` (XY), used by the file explorer too. */
export function shortCode(s: FileState): string {
  if (s.unmerged) return 'UU';
  if (s.untracked) return '??';
  if (s.ignored) return '!!';
  const x = s.staged === 'new file' ? 'A' : s.staged === 'deleted' ? 'D' : s.staged ? 'M' : ' ';
  const y = s.unstaged === 'deleted' ? 'D' : s.unstaged ? 'M' : ' ';
  return x + y;
}

function aheadBehind(st: State, a: string, b: string) {
  const A = ancestors(st, a);
  const B = ancestors(st, b);
  return { ahead: [...A].filter((x) => !B.has(x)).length, behind: [...B].filter((x) => !A.has(x)).length };
}

function upstreamLines(c: Ctx, branch: string) {
  const st = c.st;
  const up = st.upstream[branch];
  if (!up) return;
  const ref = `origin/${up}`;
  const t = st.tracking[up];
  if (!t) {
    c.p(`Your branch is based on '${ref}', but the upstream is gone.\n  (use "git branch --unset-upstream" to fixup)`);
    return;
  }
  const { ahead, behind } = aheadBehind(st, st.branches[branch], t);
  const s = (n: number) => `${n} commit${n > 1 ? 's' : ''}`;
  if (!ahead && !behind) c.p(`Your branch is up to date with '${ref}'.`);
  else if (ahead && !behind) c.p(`Your branch is ahead of '${ref}' by ${s(ahead)}.\n  (use "git push" to publish your local commits)`);
  else if (!ahead && behind) c.p(`Your branch is behind '${ref}' by ${s(behind)}, and can be fast-forwarded.\n  (use "git pull" to update your local branch)`);
  else
    c.p(
      `Your branch and '${ref}' have diverged,\nand have ${ahead} and ${behind} different commits each, respectively.\n  (use "git pull" if you want to integrate the remote branch with yours)`
    );
}

/** Untracked paths, collapsed to "dir/" when nothing in that dir is tracked (like git). */
function collapseUntracked(st: State, paths: string[]): string[] {
  const tracked = Object.keys(st.index);
  const out = new Set<string>();
  for (const p of paths) {
    const parts = p.split('/');
    let shown = p;
    for (let k = 1; k < parts.length; k++) {
      const dir = parts.slice(0, k).join('/') + '/';
      if (!tracked.some((t) => t.startsWith(dir))) {
        shown = dir;
        break;
      }
    }
    out.add(shown);
  }
  return [...out].sort();
}

function cmdStatus(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-s', '-b', '--ignored'], [], { '--short': '-s', '--branch': '-b' });
  const fs = fileStates(st);
  const paths = Object.keys(fs).sort();
  const br = headBranch(st);
  if (has(o, '-s')) {
    if (has(o, '-b')) {
      const up = br && st.upstream[br];
      let extra = '';
      if (br && up && st.tracking[up]) {
        const { ahead, behind } = aheadBehind(st, st.branches[br], st.tracking[up]);
        const bits = [ahead && `ahead ${ahead}`, behind && `behind ${behind}`].filter(Boolean);
        if (bits.length) extra = ` [${bits.join(', ')}]`;
      }
      c.segs({ t: '## ' }, { t: br || 'HEAD (no branch)', c: 'green' }, ...(up ? [{ t: '...' }, { t: 'origin/' + up, c: 'red' as Color }] : []), { t: extra });
    }
    for (const p of paths) {
      const code = shortCode(fs[p]);
      if (code === '  ' || (code === '!!' && !has(o, '--ignored'))) continue;
      if (code === '??' || code === '!!' || code === 'UU') c.segs({ t: code, c: 'red' }, { t: ' ' + p });
      else c.segs({ t: code[0], c: 'green' }, { t: code[1], c: 'red' }, { t: ' ' + p });
    }
    return;
  }
  if (br) c.p(`On branch ${br}`);
  else c.segs({ t: 'HEAD detached at ', c: 'red' }, { t: short(st.seq?.kind === 'rebase' ? headId(st)! : headId(st)!), c: 'red' });
  if (st.seq?.kind === 'rebase') {
    c.p(`interactive rebase in progress; onto ${short(st.seq.onto!)}`);
    c.p(`You are currently rebasing branch '${st.seq.branch}' on '${short(st.seq.onto!)}'.`);
    c.p(st.unmerged.length ? '  (fix conflicts and then run "git rebase --continue")' : '  (all conflicts fixed: run "git rebase --continue")');
    c.p('  (use "git rebase --skip" to skip this patch)\n  (use "git rebase --abort" to check out the original branch)\n');
  } else if (br) upstreamLines(c, br);
  if (st.seq?.kind === 'merge') {
    if (st.unmerged.length) c.p('\nYou have unmerged paths.\n  (fix conflicts and run "git commit")\n  (use "git merge --abort" to abort the merge)');
    else c.p('\nAll conflicts fixed but you are still merging.\n  (use "git commit" to conclude merge)');
  }
  if (st.seq?.kind === 'cherry-pick' || st.seq?.kind === 'revert') {
    const k = st.seq.kind;
    c.p(`\nYou are currently ${k === 'revert' ? 'reverting' : 'cherry-picking'} commit ${short(st.seq.theirs!)}.`);
    c.p(st.unmerged.length ? `  (fix conflicts and run "git ${k} --continue")` : `  (all conflicts fixed: run "git ${k} --continue")`);
    c.p(`  (use "git ${k} --abort" to cancel the ${k} operation)`);
  }
  const staged = paths.filter((p) => fs[p].staged);
  const unstaged = paths.filter((p) => fs[p].unstaged);
  const unmerged = paths.filter((p) => fs[p].unmerged);
  const untracked = collapseUntracked(
    st,
    paths.filter((p) => fs[p].untracked)
  );
  const ignored = paths.filter((p) => fs[p].ignored);
  const pad = (k: string) => (k + ':').padEnd(12);
  if (staged.length) {
    c.p('\nChanges to be committed:\n  (use "git restore --staged <file>..." to unstage)');
    for (const p of staged) c.p(`\t${pad(fs[p].staged!)}${p}`, 'green');
  }
  if (unmerged.length) {
    c.p('\nUnmerged paths:\n  (use "git add <file>..." to mark resolution)');
    for (const p of unmerged) c.p(`\tboth modified:   ${p}`, 'red');
  }
  if (unstaged.length) {
    c.p('\nChanges not staged for commit:\n  (use "git add <file>..." to update what will be committed)\n  (use "git restore <file>..." to discard changes in working directory)');
    for (const p of unstaged) c.p(`\t${pad(fs[p].unstaged!)}${p}`, 'red');
  }
  if (untracked.length) {
    c.p('\nUntracked files:\n  (use "git add <file>..." to include in what will be committed)');
    for (const p of untracked) c.p(`\t${p}`, 'red');
  }
  if (has(o, '--ignored') && ignored.length) {
    c.p('\nIgnored files:\n  (use "git add -f <file>..." to include in what will be committed)');
    for (const p of collapseUntracked(st, ignored)) c.p(`\t${p}`, 'red');
  }
  c.p('');
  if (!staged.length && !unmerged.length) {
    if (unstaged.length) c.p('no changes added to commit (use "git add" and/or "git commit -a")');
    else if (untracked.length) c.p('nothing added to commit but untracked files present (use "git add" to track)');
    else if (!st.seq) c.p('nothing to commit, working tree clean');
  }
  c.ev('status');
}

// ---------- helpers for output ----------

function decorations(st: State, id: string): Seg[] {
  const groups: Seg[][] = [];
  const hb = headBranch(st);
  if (headId(st) === id) groups.push(hb ? [{ t: 'HEAD -> ', c: 'cyan' }, { t: hb, c: 'green' }] : [{ t: 'HEAD', c: 'cyan' }]);
  for (const n of localRefs(st)[id] || []) {
    if (n === hb && headId(st) === id) continue;
    groups.push([{ t: n, c: n.startsWith('origin/') ? 'red' : n.startsWith('tag:') ? 'yellow' : 'green' }]);
  }
  if (!groups.length) return [];
  const out: Seg[] = [{ t: ' (', c: 'yellow' }];
  groups.forEach((g, i) => {
    if (i) out.push({ t: ', ', c: 'yellow' });
    out.push(...g);
  });
  out.push({ t: ')', c: 'yellow' });
  return out;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(t: number) {
  const d = new Date((t + 7 * 3600) * 1000);
  const hh = [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  return `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${hh} ${d.getUTCFullYear()} +0700`;
}

function author(st: State) {
  return `${st.config['user.name'] || 'Student'} <${st.config['user.email'] || 'student@example.com'}>`;
}

function statLines(c: Ctx, a: Tree, b: Tree, withModes = true) {
  const paths = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]).sort();
  let ins = 0;
  let del = 0;
  const rows = paths.map((p) => {
    const ch = countChanges(a[p], b[p]);
    ins += ch.add;
    del += ch.del;
    return { p, ch };
  });
  const w = Math.max(0, ...rows.map((r) => r.p.length));
  for (const r of rows) {
    const n = r.ch.add + r.ch.del;
    c.segs({ t: ` ${r.p.padEnd(w)} | ${String(n).padStart(2)} ` }, { t: '+'.repeat(Math.min(r.ch.add, 30)), c: 'green' }, { t: '-'.repeat(Math.min(r.ch.del, 30)), c: 'red' });
  }
  if (!paths.length) return;
  const parts = [`${paths.length} file${paths.length > 1 ? 's' : ''} changed`];
  if (ins || !del) parts.push(`${ins} insertion${ins === 1 ? '' : 's'}(+)`);
  if (del) parts.push(`${del} deletion${del === 1 ? '' : 's'}(-)`);
  c.p(' ' + parts.join(', '));
  if (withModes)
    for (const p of paths) {
      if (a[p] === undefined) c.p(` create mode 100644 ${p}`);
      else if (b[p] === undefined) c.p(` delete mode 100644 ${p}`);
    }
}

function commitSummary(c: Ctx, id: string, root = false) {
  const st = c.st;
  const cm = st.objects[id];
  const br = headBranch(st) || 'detached HEAD';
  c.p(`[${br}${root ? ' (root-commit)' : ''} ${short(id)}] ${cm.msg.split('\n')[0]}`);
  statLines(c, treeOf(st, cm.parents[0]), cm.tree);
}

function moveProblem(c: Ctx, bad: MoveProblem, what: 'checkout' | 'merge', verb: string): never {
  if (bad.overwritten.length) {
    c.p(`error: Your local changes to the following files would be overwritten by ${what}:`, 'err');
    for (const p of bad.overwritten) c.p(`\t${p}`, 'err');
    c.p(`Please commit your changes or stash them before you ${verb}.`, 'err');
  }
  if (bad.untracked.length) {
    c.p(`error: The following untracked working tree files would be overwritten by ${what}:`, 'err');
    for (const p of bad.untracked) c.p(`\t${p}`, 'err');
    c.p(`Please move or remove them before you ${verb}.`, 'err');
  }
  c.p('Aborting', 'err');
  c.tip('Git không cho mất thay đổi chưa commit. Hãy `git commit` hoặc `git stash` trước, rồi chạy lại lệnh.');
  throw new Fail('blocked');
}

function needRev(c: Ctx, rev: string, msg?: string): string {
  const id = resolve(c.st, rev);
  if (!id) c.fail(msg || `fatal: ambiguous argument '${rev}': unknown revision or path not in the working tree.`);
  return id;
}

function noSeq(c: Ctx, action: string) {
  const s = c.st.seq;
  if (!s) return;
  if (s.kind === 'merge') c.fail(`error: ${action} is not possible because you have unmerged files.\nhint: Fix them up in the work tree, and then use 'git add/rm <file>'\nhint: as appropriate to mark resolution and make a commit.\nfatal: Exiting because of an unresolved conflict.`);
  c.fail(`error: ${action} is not possible: a ${s.kind} is in progress.\nhint: use "git ${s.kind} --continue" or "git ${s.kind} --abort".`);
}

// ---------- add / rm / mv / restore ----------

function cmdAdd(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-A', '-u', '-f', '-v', '-n'], [], { '--all': '-A', '--update': '-u', '--force': '-f', '--verbose': '-v', '--dry-run': '-n' });
  let specs = [...o.pos, ...o.after];
  if (has(o, '-A') && !specs.length) specs = ['.'];
  if (has(o, '-u') && !specs.length) specs = ['.'];
  if (!specs.length) {
    c.p('Nothing specified, nothing added.\nhint: Maybe you wanted to say \'git add .\'?\nhint: Disable this message with "git config advice.addEmptyPathspec false"');
    return;
  }
  const rules = ignoreRules(st);
  const all = [...new Set([...Object.keys(st.work), ...Object.keys(st.index)])].sort();
  const ignoredHit: string[] = [];
  const touched: string[] = [];
  for (const spec of specs) {
    const hits = all.filter((p) => matchSpec(spec, p));
    if (!hits.length) c.fail(`fatal: pathspec '${spec}' did not match any files`);
    for (const p of hits) {
      const tracked = p in st.index;
      if (has(o, '-u') && !tracked) continue;
      if (!tracked && isIgnored(st, p, rules) && !has(o, '-f')) {
        const explicit = spec.replace(/^\.\//, '') === p;
        if (explicit) ignoredHit.push(p);
        continue;
      }
      if (st.index[p] === st.work[p] && !st.unmerged.includes(p)) continue;
      touched.push(p);
    }
  }
  if (ignoredHit.length) {
    c.p('The following paths are ignored by one of your .gitignore files:', 'err');
    for (const p of ignoredHit) c.p(p, 'err');
    c.p('hint: Use -f if you really want to add them.\nhint: Disable this message with "git config advice.addIgnoredFile false"', 'err');
    c.ev('add:ignored');
    if (ignoredHit.some((p) => p.includes('.env'))) c.tip('Đúng là phải chặn: `.env` chứa mật khẩu. Đừng bao giờ `git add -f` file bí mật.');
    throw new Fail('ignored');
  }
  for (const p of touched) {
    if (has(o, '-v') || has(o, '-n')) c.p(st.work[p] === undefined ? `remove '${p}'` : `add '${p}'`);
    if (has(o, '-n')) continue;
    setP(st.index, p, st.work[p]);
    st.unmerged = st.unmerged.filter((u) => u !== p);
    if (st.work[p]?.includes('<<<<<<<')) c.tip(`${p} vẫn còn conflict marker <<<<<<< ... >>>>>>>. Git không kiểm tra hộ bạn: sửa xong hết rồi hãy add.`);
  }
  if (touched.length) c.ev('add');
}

function cmdRm(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--cached', '-r', '-f', '-q'], [], { '--force': '-f', '--quiet': '-q' });
  const specs = [...o.pos, ...o.after];
  if (!specs.length) c.fail('usage: git rm [<options>] [--] <file>...');
  const H = headTree(st);
  const hits: string[] = [];
  for (const spec of specs) {
    const h = Object.keys(st.index).filter((p) => matchSpec(spec, p));
    if (!h.length) c.fail(`fatal: pathspec '${spec}' did not match any files`);
    if (!has(o, '-r') && h.some((p) => p !== spec.replace(/^\.\//, ''))) c.fail(`fatal: not removing '${spec}' recursively without -r`);
    hits.push(...h);
  }
  if (!has(o, '-f')) {
    const local = hits.filter((p) => (has(o, '--cached') ? st.index[p] !== H[p] && st.work[p] !== st.index[p] : st.index[p] !== H[p] || st.work[p] !== st.index[p]));
    if (local.length) {
      c.p(`error: the following file${local.length > 1 ? 's have' : ' has'} ${has(o, '--cached') ? 'staged content different from both the\nfile and the HEAD' : 'local modifications'}:`, 'err');
      for (const p of local) c.p(`    ${p}`, 'err');
      c.p('(use --cached to keep the file, or -f to force removal)', 'err');
      throw new Fail('rm');
    }
  }
  for (const p of hits) {
    delete st.index[p];
    if (!has(o, '--cached')) delete st.work[p];
    if (!has(o, '-q')) c.p(`rm '${p}'`);
  }
  if (has(o, '--cached')) c.tip('File vẫn còn trên đĩa nhưng sẽ bị xoá khỏi repo ở commit tới. Thêm nó vào .gitignore để Git thôi theo dõi.');
  c.ev('rm');
}

function cmdMv(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-f'], []);
  if (o.pos.length !== 2) c.fail('usage: git mv [<options>] <source> <destination>');
  const [a, b] = o.pos;
  if (!(a in st.index)) c.fail(`fatal: not under version control, source=${a}, destination=${b}`);
  if (b in st.work && !has(o, '-f')) c.fail(`fatal: destination exists, source=${a}, destination=${b}`);
  st.index[b] = st.index[a];
  st.work[b] = st.work[a];
  delete st.index[a];
  delete st.work[a];
}

function cmdRestore(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-S', '-W'], ['-s'], { '--staged': '-S', '--worktree': '-W', '--source': '-s' });
  const specs = [...o.pos, ...o.after];
  if (!specs.length) c.fail('fatal: you must specify path(s) to restore');
  const staged = has(o, '-S');
  const work = has(o, '-W') || !staged;
  const srcRev = val(o, '-s');
  const src = srcRev ? treeOf(st, needRev(c, srcRev)) : staged ? headTree(st) : st.index;
  const pool = [...new Set([...Object.keys(src), ...Object.keys(st.index), ...(work ? Object.keys(st.work) : [])])];
  for (const spec of specs) {
    const hits = pool.filter((p) => matchSpec(spec, p) && (p in src || p in st.index || p in headTree(st)));
    if (!hits.length) c.fail(`error: pathspec '${spec}' did not match any file(s) known to git`);
    for (const p of hits) {
      if (st.unmerged.includes(p) && !staged) c.fail(`error: path '${p}' is unmerged`);
      if (staged) setP(st.index, p, srcRev || staged ? src[p] : st.index[p]);
      if (work) setP(st.work, p, staged && !srcRev ? st.index[p] : src[p]);
    }
  }
  c.ev(staged ? 'restore:staged' : 'restore');
}

// ---------- commit ----------

function cmdCommit(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-a', '--amend', '--no-edit', '--allow-empty', '-q', '-v'], ['-m'], { '--all': '-a', '--message': '-m', '--quiet': '-q' });
  if (st.seq?.kind === 'rebase') c.fail('error: a rebase is in progress.\n» Trong sandbox: `git add` file đã sửa rồi chạy `git rebase --continue` (nó sẽ tự commit).');
  if (st.unmerged.length)
    c.fail(
      `error: Committing is not possible because you have unmerged files.\nhint: Fix them up in the work tree, and then use 'git add/rm <file>'\nhint: as appropriate to mark resolution and make a commit.\nfatal: Exiting because of an unresolved conflict.\nU\t${st.unmerged.join('\nU\t')}`
    );
  if (has(o, '-a')) {
    for (const p of Object.keys(st.index)) setP(st.index, p, st.work[p]);
  }
  const amend = has(o, '--amend');
  const hid = headId(st);
  const prev = hid ? st.objects[hid] : undefined;
  let msg = o.f['-m']?.join('\n\n');
  if (!msg && st.seq) msg = st.seq.msg;
  if (!msg && amend && prev) msg = prev.msg;
  if (!msg) {
    c.fail('Aborting commit due to empty commit message.\n» Sandbox không mở được editor (vim/nano): dùng `git commit -m "nội dung"`.', 'err');
  }
  const H = headTree(st);
  const same = JSON.stringify(sortTree(st.index)) === JSON.stringify(sortTree(amend && prev ? treeOf(st, prev.parents[0]) : H));
  if (same && !st.seq && !has(o, '--allow-empty') && !amend) {
    const br = headBranch(st);
    if (br) c.p(`On branch ${br}`);
    if (br) upstreamLines(c, br);
    const fs = fileStates(st);
    const unst = Object.keys(fs).filter((p) => fs[p].unstaged);
    const untr = Object.keys(fs).filter((p) => fs[p].untracked);
    if (unst.length) {
      c.p('\nChanges not staged for commit:');
      for (const p of unst) c.p(`\tmodified:   ${p}`, 'red');
      c.p('\nno changes added to commit (use "git add" and/or "git commit -a")');
      c.tip('Bạn sửa file nhưng chưa `git add`. Commit chỉ lấy những gì đã ở staging area.');
    } else if (untr.length) {
      c.p('\nnothing added to commit but untracked files present (use "git add" to track)');
    } else c.p('nothing to commit, working tree clean');
    throw new Fail('nothing');
  }
  let parents: string[];
  let reflog: string;
  if (amend) {
    if (!prev) c.fail('fatal: You have nothing to amend.');
    parents = prev.parents;
    reflog = 'commit (amend): ';
  } else if (st.seq?.kind === 'merge') {
    parents = [hid!, st.seq.theirs!];
    reflog = 'commit (merge): ';
  } else {
    parents = hid ? [hid] : [];
    reflog = st.seq?.kind === 'cherry-pick' ? 'cherry-pick: ' : st.seq?.kind === 'revert' ? 'revert: ' : 'commit: ';
  }
  const auth = st.seq?.kind === 'cherry-pick' && st.seq.theirs ? st.objects[st.seq.theirs].author : author(st);
  const id = makeCommit(st, parents, msg, st.index, auth);
  setHead(st, id, reflog + msg.split('\n')[0]);
  if (!has(o, '-q')) commitSummary(c, id, !parents.length);
  if (amend) {
    c.ev('amend');
    const br = headBranch(st);
    const up = br && st.upstream[br];
    if (up && st.tracking[up] && ancestors(st, st.tracking[up]).has(hid!) && !ancestors(st, id).has(hid!))
      c.tip('Commit cũ đã được push. Amend tạo commit MỚI thay thế nó, nên lần push tới sẽ bị reject trừ khi force push. Chỉ amend commit chưa push.');
  }
  if (st.seq) c.ev('commit:' + st.seq.kind);
  st.seq = null;
  c.ev('commit');
}

function sortTree(t: Tree): [string, string][] {
  return Object.entries(t).sort(([a], [b]) => (a < b ? -1 : 1));
}

// ---------- diff / log / show ----------

function contentId(s: string | undefined) {
  return s === undefined ? '0000000' : hashId('blob ' + s).slice(0, 7);
}

function printDiff(c: Ctx, a: Tree, b: Tree, filter: string[], mode: 'patch' | 'stat' | 'name') {
  const paths = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p] && (!filter.length || filter.some((f) => matchSpec(f, p)))).sort();
  if (mode === 'name') {
    for (const p of paths) c.p(p);
    return paths.length;
  }
  if (mode === 'stat') {
    const aa: Tree = {};
    const bb: Tree = {};
    for (const p of paths) {
      setP(aa, p, a[p]);
      setP(bb, p, b[p]);
    }
    statLines(c, aa, bb, false);
    return paths.length;
  }
  for (const p of paths) {
    c.p(`diff --git a/${p} b/${p}`, 'bold');
    if (a[p] === undefined) c.p('new file mode 100644', 'bold');
    if (b[p] === undefined) c.p('deleted file mode 100644', 'bold');
    c.p(`index ${contentId(a[p])}..${contentId(b[p])}${a[p] !== undefined && b[p] !== undefined ? ' 100644' : ''}`, 'bold');
    c.p(a[p] === undefined ? '--- /dev/null' : `--- a/${p}`, 'bold');
    c.p(b[p] === undefined ? '+++ /dev/null' : `+++ b/${p}`, 'bold');
    for (const l of unified(a[p], b[p])) c.p(l.text, l.kind === 'hunk' ? 'cyan' : l.kind === 'add' ? 'green' : l.kind === 'del' ? 'red' : undefined);
  }
  return paths.length;
}

function cmdDiff(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--staged', '--stat', '--name-only'], [], { '--cached': '--staged' });
  const mode = has(o, '--stat') ? 'stat' : has(o, '--name-only') ? 'name' : 'patch';
  const revs: string[] = [];
  const paths = [...o.after];
  for (const a of o.pos) {
    if (a.includes('..')) {
      const [x, y] = a.split(/\.\.\.?/);
      revs.push(x || 'HEAD', y || 'HEAD');
    } else if (resolve(st, a)) revs.push(a);
    else paths.push(a);
  }
  let n: number;
  if (revs.length >= 2) n = printDiff(c, treeOf(st, needRev(c, revs[0])), treeOf(st, needRev(c, revs[1])), paths, mode);
  else if (has(o, '--staged')) n = printDiff(c, revs[0] ? treeOf(st, needRev(c, revs[0])) : headTree(st), st.index, paths, mode);
  else if (revs.length === 1) {
    const work: Tree = {};
    for (const p of new Set([...Object.keys(st.index), ...Object.keys(treeOf(st, needRev(c, revs[0])))])) setP(work, p, st.work[p]);
    n = printDiff(c, treeOf(st, needRev(c, revs[0])), work, paths, mode);
  } else {
    const work: Tree = {};
    for (const p of Object.keys(st.index)) setP(work, p, st.work[p]);
    n = printDiff(c, st.index, work, paths, mode);
    if (!n && Object.keys(st.index).some((p) => st.index[p] !== headTree(st)[p]))
      c.tip('`git diff` không hiện gì vì thay đổi đã được stage. Xem chúng bằng `git diff --staged`.');
  }
  c.ev(has(o, '--staged') ? 'diff:staged' : 'diff');
  return n;
}

function logHeader(c: Ctx, id: string, prefix = '', rest = '') {
  const st = c.st;
  const cm = st.objects[id];
  c.segs({ t: prefix }, { t: `commit ${id}`, c: 'yellow' }, ...decorations(st, id));
  if (cm.parents.length > 1) c.p(`${rest}Merge: ${cm.parents.map(short).join(' ')}`);
  c.p(`${rest}Author: ${cm.author}`);
  c.p(`${rest}Date:   ${fmtDate(cm.time)}`);
  c.p(rest);
  for (const l of cm.msg.split('\n')) c.p(`${rest}    ${l}`);
}

function cmdLog(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--oneline', '--graph', '--all', '--decorate', '--stat', '-p', '--reverse'], ['-n'], { '--max-count': '-n', '--patch': '-p' });
  const n = val(o, '-n') ? Number(val(o, '-n')) : Infinity;
  let ids: string[];
  const range = o.pos.find((a) => a.includes('..'));
  if (range) {
    const [a, b] = range.split('..');
    const ex = ancestors(st, needRev(c, a || 'HEAD'));
    ids = reachable(st, [needRev(c, b || 'HEAD')]).filter((x) => !ex.has(x));
  } else if (has(o, '--all')) ids = reachable(st, allTips(st));
  else if (o.pos.length) ids = reachable(st, o.pos.map((r) => needRev(c, r)));
  else ids = reachable(st, [headId(st)]);
  const paths = o.after;
  if (paths.length) ids = ids.filter((id) => {
    const cm = st.objects[id];
    const pt = treeOf(st, cm.parents[0]);
    return Object.keys({ ...pt, ...cm.tree }).some((p) => pt[p] !== cm.tree[p] && paths.some((f) => matchSpec(f, p)));
  });
  ids = ids.slice(0, n);
  if (has(o, '--reverse')) ids.reverse();
  const g = has(o, '--graph') ? asciiGraph(layout(st, ids).rows) : null;
  ids.forEach((id, k) => {
    const pre = g ? g[k].first : '';
    const rest = g ? g[k].rest : '';
    const cm = st.objects[id];
    if (has(o, '--oneline')) c.segs({ t: pre }, { t: short(id), c: 'yellow' }, ...decorations(st, id), { t: ' ' + cm.msg.split('\n')[0] });
    else {
      logHeader(c, id, pre, rest);
      if (has(o, '--stat')) statLines(c, treeOf(st, cm.parents[0]), cm.tree, false);
      if (has(o, '-p')) printDiff(c, treeOf(st, cm.parents[0]), cm.tree, [], 'patch');
      if (k < ids.length - 1) c.p(rest);
    }
  });
  c.ev(has(o, '--graph') ? 'log:graph' : 'log');
}

function cmdShow(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--stat', '--oneline', '--name-only'], []);
  const arg = o.pos[0] || 'HEAD';
  const colon = arg.indexOf(':');
  if (colon >= 0) {
    const id = needRev(c, arg.slice(0, colon) || 'HEAD');
    const p = arg.slice(colon + 1);
    const t = treeOf(st, id);
    if (!(p in t)) c.fail(`fatal: path '${p}' does not exist in '${arg.slice(0, colon) || 'HEAD'}'`);
    c.p(t[p].replace(/\n$/, ''));
    return;
  }
  const id = needRev(c, arg);
  const cm = st.objects[id];
  if (has(o, '--oneline')) c.segs({ t: short(id), c: 'yellow' }, ...decorations(st, id), { t: ' ' + cm.msg.split('\n')[0] });
  else logHeader(c, id);
  c.p('');
  if (cm.parents.length > 1) {
    c.tip('Đây là merge commit: nó có 2 parent nên `git show` không in diff đơn giản. Thử `git diff ' + short(cm.parents[0]) + ' ' + short(id) + '`.');
    return;
  }
  printDiff(c, treeOf(st, cm.parents[0]), cm.tree, [], has(o, '--stat') ? 'stat' : has(o, '--name-only') ? 'name' : 'patch');
}

// ---------- branch / switch / checkout ----------

function validBranch(name: string) {
  return /^[A-Za-z0-9._\-/]+$/.test(name) && !name.includes('..') && !name.endsWith('/') && !name.startsWith('-') && !name.endsWith('.lock') && !name.startsWith('/') && name !== 'HEAD';
}

function cmdBranch(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-a', '-r', '-v', '-d', '-D', '-m', '-M', '--list', '--merged', '--no-merged', '--unset-upstream', '--show-current'], ['-u'], {
    '--all': '-a',
    '--remotes': '-r',
    '--verbose': '-v',
    '--delete': '-d',
    '--move': '-m',
    '--set-upstream-to': '-u',
  });
  const cur = headBranch(st);
  if (has(o, '--show-current')) {
    if (cur) c.p(cur);
    return;
  }
  if (has(o, '-u')) {
    const up = val(o, '-u')!;
    const b = o.pos[0] || cur;
    if (!b) c.fail('fatal: could not set upstream of HEAD to ' + up + ' when it does not point to any branch.');
    const name = up.replace(/^origin\//, '');
    if (!st.tracking[name]) c.fail(`error: the requested upstream branch '${up}' does not exist\nhint: did you forget to run "git fetch" or "git push -u origin ${b}"?`);
    st.upstream[b] = name;
    c.p(`branch '${b}' set up to track 'origin/${name}'.`);
    return;
  }
  if (has(o, '--unset-upstream')) {
    if (cur) delete st.upstream[cur];
    return;
  }
  if (has(o, '-d', '-D')) {
    if (!o.pos.length) c.fail('fatal: branch name required');
    for (const b of o.pos) {
      if (has(o, '-r')) {
        const n = b.replace(/^origin\//, '');
        if (!st.tracking[n]) c.fail(`error: remote-tracking branch '${b}' not found.`);
        c.p(`Deleted remote-tracking branch origin/${n} (was ${short(st.tracking[n])}).`);
        delete st.tracking[n];
        continue;
      }
      const id = st.branches[b];
      if (!id) c.fail(`error: branch '${b}' not found.`);
      if (b === cur) c.fail(`error: cannot delete branch '${b}' used by worktree at '/home/student/oop-demo'\n» Đang đứng trên branch này. Hãy \`git switch main\` trước.`);
      const up = st.upstream[b] && st.tracking[st.upstream[b]];
      const mergedInto = up || headId(st);
      if (!has(o, '-D') && mergedInto && !isAncestor(st, id, mergedInto)) {
        c.fail(`error: the branch '${b}' is not fully merged.\nhint: If you are sure you want to delete it, run 'git branch -D ${b}'\n» -D xoá luôn kể cả commit chưa merge (vẫn cứu được bằng \`git reflog\` trong một thời gian).`);
      }
      delete st.branches[b];
      delete st.upstream[b];
      c.p(`Deleted branch ${b} (was ${short(id)}).`);
      c.ev('branch:delete');
    }
    return;
  }
  if (has(o, '-m', '-M')) {
    const [a, b] = o.pos.length === 2 ? o.pos : [cur, o.pos[0]];
    if (!a || !b) c.fail('fatal: branch name required');
    if (!st.branches[a]) c.fail(`error: refname refs/heads/${a} not found`);
    if (!validBranch(b)) c.fail(`fatal: '${b}' is not a valid branch name`);
    if (st.branches[b] && !has(o, '-M')) c.fail(`fatal: a branch named '${b}' already exists`);
    st.branches[b] = st.branches[a];
    delete st.branches[a];
    if (st.upstream[a]) {
      st.upstream[b] = st.upstream[a];
      delete st.upstream[a];
    }
    if (cur === a) st.head = { branch: b };
    return;
  }
  if (o.pos.length && !has(o, '--list')) {
    const [name, start] = o.pos;
    if (!validBranch(name)) c.fail(`fatal: '${name}' is not a valid branch name`);
    if (st.branches[name]) c.fail(`fatal: a branch named '${name}' already exists`);
    const id = needRev(c, start || 'HEAD', `fatal: not a valid object name: '${start}'`);
    st.branches[name] = id;
    if (start && start.startsWith('origin/') && st.tracking[start.slice(7)]) {
      st.upstream[name] = start.slice(7);
      c.p(`branch '${name}' set up to track '${start}'.`);
    }
    c.ev('branch:create');
    if (!start) c.tip(`Đã tạo branch '${name}' nhưng bạn VẪN đang ở '${cur || 'HEAD'}'. Dùng \`git switch ${name}\` để chuyển (hoặc lần sau dùng \`git switch -c ${name}\` cho gọn).`);
    return;
  }
  const verbose = (o.f['-v'] || []).length;
  const line = (name: string, id: string, current: boolean, remote = false) => {
    const segs: Seg[] = [{ t: current ? '* ' : '  ' }, { t: name, c: current ? 'green' : remote ? 'red' : undefined }];
    if (verbose) {
      const w = Math.max(...Object.keys(st.branches).map((b) => b.length), 10);
      segs.push({ t: ' '.repeat(Math.max(1, w - name.length + 1)) + short(id) + ' ' });
      const up = !remote && st.upstream[name];
      if (up && verbose > 1) {
        const t = st.tracking[up];
        let info = `origin/${up}`;
        if (t) {
          const { ahead, behind } = aheadBehind(st, id, t);
          const bits = [ahead && `ahead ${ahead}`, behind && `behind ${behind}`].filter(Boolean);
          if (bits.length) info += ': ' + bits.join(', ');
        } else info += ': gone';
        segs.push({ t: '[' }, { t: `origin/${up}`, c: 'blue' }, { t: info.slice(`origin/${up}`.length) + '] ' });
      }
      segs.push({ t: st.objects[id].msg.split('\n')[0] });
    }
    c.segs(...segs);
  };
  const merged = has(o, '--merged') ? ancestors(st, headId(st)) : null;
  const filt = (id: string) => (merged ? merged.has(id) : has(o, '--no-merged') ? !ancestors(st, headId(st)).has(id) : true);
  if (!has(o, '-r')) {
    if (!cur) c.segs({ t: '* ' }, { t: `(HEAD detached at ${short(headId(st)!)})`, c: 'green' });
    for (const b of Object.keys(st.branches).sort()) if (filt(st.branches[b])) line(b, st.branches[b], b === cur);
  }
  if (has(o, '-a', '-r')) for (const b of Object.keys(st.tracking).sort()) line((has(o, '-a') ? 'remotes/' : '') + 'origin/' + b, st.tracking[b], false, true);
  c.ev('branch:list');
}

function detachedWarning(c: Ctx, oldId: string | undefined) {
  const st = c.st;
  if (!oldId) return;
  const keep = new Set<string>();
  for (const t of [...Object.values(st.branches), ...Object.values(st.tracking), ...Object.values(st.tags)]) for (const a of ancestors(st, t)) keep.add(a);
  const lost = reachable(st, [oldId]).filter((x) => !keep.has(x));
  if (!lost.length) return;
  c.p(`Warning: you are leaving ${lost.length} commit${lost.length > 1 ? 's' : ''} behind, not connected to\nany of your branches:\n`);
  for (const x of lost.slice(0, 4)) c.p(`  ${short(x)} ${st.objects[x].msg.split('\n')[0]}`);
  c.p(`\nIf you want to keep ${lost.length > 1 ? 'them' : 'it'} by creating a new branch, this may be a good time\nto do so with:\n\n git branch <new-branch-name> ${short(oldId)}\n`);
  c.tip('Những commit này giờ chỉ còn trong `git reflog`. Tạo branch ngay nếu muốn giữ chúng.');
}

/** Switch HEAD to a branch (or detached commit), carrying local changes like git. */
function goTo(c: Ctx, target: { branch: string } | { detached: string }, label: string, create?: { name: string; start: string; track?: string }) {
  const st = c.st;
  if (st.seq) {
    if (st.seq.kind === 'merge') c.fail('fatal: cannot switch branch while merging\nConsider "git merge --quit" or "git worktree add".\n» Hoàn tất merge (`git commit`) hoặc huỷ (`git merge --abort`) trước.');
    c.fail(`fatal: cannot switch branch while ${st.seq.kind === 'rebase' ? 'rebasing' : st.seq.kind + 'ing'}\n» Dùng \`git ${st.seq.kind} --continue\` hoặc \`--abort\` trước.`);
  }
  const fromId = headId(st);
  const fromName = headBranch(st) || short(fromId || '');
  const toId = 'branch' in target ? (create ? create.start : st.branches[target.branch]) : target.detached;
  if ('branch' in target && headBranch(st) === target.branch && !create) {
    c.p(`Already on '${target.branch}'`);
    upstreamLines(c, target.branch);
    return;
  }
  const bad = moveTree(st, headTree(st), treeOf(st, toId));
  if (bad) moveProblem(c, bad, 'checkout', 'switch branches');
  const wasDetached = !headBranch(st);
  if (create) {
    st.branches[create.name] = create.start;
    if (create.track) st.upstream[create.name] = create.track;
  }
  if (headBranch(st)) st.prevBranch = headBranch(st);
  st.head = target;
  logRef(st, toId, `checkout: moving from ${fromName} to ${label}`);
  // carried local changes
  const fs = fileStates(st);
  for (const p of Object.keys(fs).sort()) {
    const code = shortCode(fs[p]);
    if (code !== '  ' && code !== '??' && code !== '!!') c.p(`${code.trim()[0] === 'A' ? 'A' : code.includes('D') ? 'D' : 'M'}\t${p}`);
  }
  if (wasDetached && fromId) detachedWarning(c, fromId);
  if ('branch' in target) {
    if (create?.track) c.p(`branch '${create.name}' set up to track 'origin/${create.track}'.`);
    c.p(create ? `Switched to a new branch '${target.branch}'` : `Switched to branch '${target.branch}'`);
    upstreamLines(c, target.branch);
  } else {
    c.p(`HEAD is now at ${short(toId)} ${st.objects[toId].msg.split('\n')[0]}`);
  }
  c.ev('switch');
}

function detachNote(c: Ctx, rev: string) {
  c.p(
    `Note: switching to '${rev}'.\n\nYou are in 'detached HEAD' state. You can look around, make experimental\nchanges and commit them, and you can discard any commits you make in this\nstate without impacting any branches by switching back to a branch.\n\nIf you want to create a new branch to retain commits you create, you may\ndo so (now or later) by using -c with the switch command. Example:\n\n  git switch -c <new-branch-name>\n\nOr undo this operation with:\n\n  git switch -\n`
  );
  c.tip('Detached HEAD = HEAD trỏ thẳng vào commit, không qua branch. Commit ở đây sẽ "lạc" khi bạn switch đi, trừ khi tạo branch.');
  c.ev('detached');
}

function cmdSwitch(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--detach', '-d', '--discard-changes', '-f'], ['-c', '-C'], { '--create': '-c', '--force-create': '-C' });
  const create = val(o, '-c') || val(o, '-C');
  if (create) {
    if (!validBranch(create)) c.fail(`fatal: '${create}' is not a valid branch name`);
    if (st.branches[create] && !has(o, '-C')) c.fail(`fatal: a branch named '${create}' already exists`);
    const startRev = o.pos[0] || 'HEAD';
    const start = needRev(c, startRev, `fatal: invalid reference: ${startRev}`);
    const track = startRev.startsWith('origin/') && st.tracking[startRev.slice(7)] ? startRev.slice(7) : undefined;
    goTo(c, { branch: create }, create, { name: create, start, track });
    c.ev('switch:create');
    return;
  }
  let name = o.pos[0];
  if (!name) c.fail('fatal: missing branch or commit argument');
  if (name === '-') {
    if (!st.prevBranch || !st.branches[st.prevBranch]) c.fail('fatal: invalid reference: @{-1}');
    name = st.prevBranch;
  }
  if (has(o, '--detach', '-d')) {
    const id = needRev(c, name, `fatal: invalid reference: ${name}`);
    goTo(c, { detached: id }, name);
    return;
  }
  if (st.branches[name]) return goTo(c, { branch: name }, name);
  if (st.tracking[name]) {
    goTo(c, { branch: name }, name, { name, start: st.tracking[name], track: name });
    return;
  }
  if (resolve(st, name))
    c.fail(`fatal: a branch is expected, got ${name.startsWith('origin/') ? 'remote branch' : 'commit'} '${name}'\nhint: If you want to detach HEAD at the commit, try again with the --detach option.${name.startsWith('origin/') ? `\n» Muốn làm việc trên branch remote? Dùng \`git switch ${name.slice(7)}\` (Git tự tạo branch local theo dõi nó).` : ''}`);
  if (st.remote[name]) c.fail(`fatal: invalid reference: ${name}\n» Branch '${name}' có trên server nhưng máy bạn chưa biết. Chạy \`git fetch\` trước.`);
  c.fail(`fatal: invalid reference: ${name}\n» Muốn tạo branch mới? Dùng \`git switch -c ${name}\`.`);
}

function cmdCheckout(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-f', '--detach', '--ours', '--theirs'], ['-b', '-B']);
  const nb = val(o, '-b') || val(o, '-B');
  if (o.after.length || has(o, '--ours', '--theirs')) {
    // checkout [rev] -- paths: restore files
    const paths = o.after.length ? o.after : o.pos;
    const rev = o.after.length ? o.pos[0] : undefined;
    if (has(o, '--ours', '--theirs')) {
      if (st.seq?.kind !== 'merge' || !st.seq.theirs) c.fail('error: --ours/--theirs chỉ dùng khi đang merge có conflict');
      const src = has(o, '--ours') ? headTree(st) : treeOf(st, st.seq.theirs);
      for (const p of paths) setP(st.work, p, src[p]);
      c.tip(`Đã lấy bản ${has(o, '--ours') ? 'của bạn (HEAD)' : 'của branch kia'}. Nhớ \`git add\` để đánh dấu đã giải quyết.`);
      return;
    }
    const src = rev ? treeOf(st, needRev(c, rev)) : st.index;
    for (const spec of paths) {
      const hits = Object.keys({ ...src, ...st.index }).filter((p) => matchSpec(spec, p));
      if (!hits.length) c.fail(`error: pathspec '${spec}' did not match any file(s) known to git`);
      for (const p of hits) {
        if (rev) setP(st.index, p, src[p]);
        setP(st.work, p, src[p]);
      }
    }
    c.ev('restore');
    return;
  }
  if (nb) {
    if (!validBranch(nb)) c.fail(`fatal: '${nb}' is not a valid branch name`);
    if (st.branches[nb] && !has(o, '-B')) c.fail(`fatal: a branch named '${nb}' already exists`);
    const startRev = o.pos[0] || 'HEAD';
    const start = needRev(c, startRev, `fatal: '${startRev}' is not a commit and a branch '${nb}' cannot be created from it`);
    const track = startRev.startsWith('origin/') && st.tracking[startRev.slice(7)] ? startRev.slice(7) : undefined;
    goTo(c, { branch: nb }, nb, { name: nb, start, track });
    c.ev('switch:create');
    return;
  }
  let name = o.pos[0];
  if (!name) c.fail("» Dùng: git checkout <branch>, git checkout -b <mới>, git checkout -- <file>");
  if (name === '-') {
    if (!st.prevBranch) c.fail('error: pathspec \'-\' did not match any file(s) known to git');
    name = st.prevBranch;
  }
  if (st.branches[name] && !has(o, '--detach')) return goTo(c, { branch: name }, name);
  if (st.tracking[name] && !st.branches[name]) return goTo(c, { branch: name }, name, { name, start: st.tracking[name], track: name });
  const id = resolve(st, name);
  if (id) {
    const before = headId(st);
    if (headBranch(st) === undefined && before === id) {
      c.p(`HEAD is now at ${short(id)} ${st.objects[id].msg.split('\n')[0]}`);
      return;
    }
    if (st.seq) goTo(c, { detached: id }, name);
    const bad = moveTree(st, headTree(st), treeOf(st, id));
    if (bad) moveProblem(c, bad, 'checkout', 'switch branches');
    const wasDetached = !headBranch(st);
    if (headBranch(st)) st.prevBranch = headBranch(st);
    const fromName = headBranch(st) || short(before || '');
    st.head = { detached: id };
    logRef(st, id, `checkout: moving from ${fromName} to ${name}`);
    if (wasDetached) detachedWarning(c, before);
    else detachNote(c, name);
    c.p(`HEAD is now at ${short(id)} ${st.objects[id].msg.split('\n')[0]}`);
    return;
  }
  // a file path
  const hits = Object.keys(st.index).filter((p) => matchSpec(name!, p));
  if (hits.length) {
    for (const p of hits) setP(st.work, p, st.index[p]);
    c.p(`Updated ${hits.length} path${hits.length > 1 ? 's' : ''} from the index`);
    c.ev('restore');
    return;
  }
  if (st.remote[name]) c.fail(`error: pathspec '${name}' did not match any file(s) known to git\n» Branch '${name}' có trên server nhưng chưa fetch. Chạy \`git fetch\` trước.`);
  c.fail(`error: pathspec '${name}' did not match any file(s) known to git`);
}

// ---------- merge / rebase / cherry-pick / revert ----------

function stagedPaths(st: State) {
  const H = headTree(st);
  return Object.keys({ ...H, ...st.index }).filter((p) => H[p] !== st.index[p]);
}

/** Apply a 3-way merge result to index/work. Returns conflicts. */
function applyMerge(c: Ctx, base: Tree, theirs: Tree, theirsLabel: string, verb: string): string[] {
  const st = c.st;
  const ours = headTree(st);
  const m = mergeTrees(base, ours, theirs, 'HEAD', theirsLabel);
  const staged = stagedPaths(st);
  const bad = dirtyFor(st, ours, m.tree, m.conflicts);
  if (staged.length) bad.overwritten = [...new Set([...bad.overwritten, ...staged])];
  if (bad.overwritten.length || bad.untracked.length) moveProblem(c, bad, 'merge', verb);
  for (const n of m.notes) c.p(n, n.startsWith('CONFLICT') ? 'err' : undefined);
  const paths = new Set([...Object.keys(ours), ...Object.keys(m.tree)]);
  for (const p of paths) {
    if (m.conflicts.includes(p)) {
      setP(st.work, p, m.tree[p]);
      setP(st.index, p, ours[p] ?? m.tree[p]);
      continue;
    }
    if (ours[p] === m.tree[p]) continue;
    setP(st.index, p, m.tree[p]);
    setP(st.work, p, m.tree[p]);
  }
  st.unmerged = m.conflicts.slice();
  return m.conflicts;
}

function conflictTips(c: Ctx, cont: string, abort: string) {
  c.tip(
    `Có conflict! Cách xử lý:\n  1. Mở file bị conflict (click ở cột bên trái), sửa đoạn giữa <<<<<<< ======= >>>>>>> thành nội dung đúng, xoá các dòng marker\n  2. \`git add <file>\` để đánh dấu đã giải quyết\n  3. ${cont}\n  Muốn huỷ: ${abort}`
  );
}

function mergeRev(c: Ctx, rev: string, opts: { noff?: boolean; ffOnly?: boolean; msg?: string; label?: string }) {
  const st = c.st;
  const theirs = needRev(c, rev, `merge: ${rev} - not something we can merge`);
  const ours = headId(st)!;
  const label = opts.label || rev;
  if (isAncestor(st, theirs, ours)) {
    c.p('Already up to date.');
    return;
  }
  if (isAncestor(st, ours, theirs) && !opts.noff) {
    const bad = moveTree(st, headTree(st), treeOf(st, theirs));
    if (bad) moveProblem(c, bad, 'merge', 'merge');
    c.p(`Updating ${short(ours)}..${short(theirs)}\nFast-forward`);
    statLines(c, treeOf(st, ours), treeOf(st, theirs));
    setHead(st, theirs, `merge ${label}: Fast-forward`);
    c.ev('merge:ff');
    return;
  }
  if (opts.ffOnly) c.fail('fatal: Not possible to fast-forward, aborting.');
  const base = mergeBase(st, ours, theirs);
  const br = headBranch(st);
  const msg =
    opts.msg ||
    (rev.startsWith('origin/') ? `Merge remote-tracking branch '${rev}'` : st.branches[rev] ? `Merge branch '${rev}'` : `Merge commit '${short(theirs)}'`) +
      (br && br !== 'main' && br !== 'master' ? ` into ${br}` : '');
  const conflicts = applyMerge(c, treeOf(st, base), treeOf(st, theirs), label, 'merge');
  if (conflicts.length) {
    st.seq = { kind: 'merge', msg, theirs, theirsLabel: label };
    c.p('Automatic merge failed; fix conflicts and then commit the result.', 'err');
    conflictTips(c, '`git commit` (message đã có sẵn, không cần -m)', '`git merge --abort`');
    c.ev('merge:conflict');
    return;
  }
  const id = makeCommit(st, [ours, theirs], msg, st.index, author(st));
  setHead(st, id, `merge ${label}: Merge made by the 'ort' strategy.`);
  c.p("Merge made by the 'ort' strategy.");
  statLines(c, treeOf(st, ours), treeOf(st, id));
  c.ev('merge:commit');
}

function cmdMerge(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--no-ff', '--ff-only', '--abort', '--continue', '--no-edit', '--quit'], ['-m']);
  if (has(o, '--abort')) {
    if (st.seq?.kind !== 'merge') c.fail('fatal: There is no merge to abort (MERGE_HEAD missing).');
    hardReset(st, headTree(st));
    st.seq = null;
    c.ev('merge:abort');
    c.tip('Đã huỷ merge, mọi thứ quay về như trước khi merge.');
    return;
  }
  if (has(o, '--continue')) {
    if (st.seq?.kind !== 'merge') c.fail('fatal: There is no merge in progress (MERGE_HEAD missing).');
    return cmdCommit(c, []);
  }
  if (st.seq) {
    if (st.seq.kind === 'merge') c.fail('fatal: You have not concluded your merge (MERGE_HEAD exists).\nPlease, commit your changes before you merge.');
    noSeq(c, 'Merging');
  }
  if (!o.pos.length) {
    const br = headBranch(st);
    const up = br && st.upstream[br];
    if (!up) c.fail('fatal: No remote for the current branch.');
    o.pos.push('origin/' + up);
  }
  if (!headBranch(st)) c.tip('Bạn đang ở detached HEAD: merge commit sẽ không thuộc branch nào.');
  mergeRev(c, o.pos[0], { noff: has(o, '--no-ff'), ffOnly: has(o, '--ff-only'), msg: o.f['-m']?.join('\n\n') });
}

function localDirty(st: State) {
  const H = headTree(st);
  return Object.keys({ ...H, ...st.index, ...st.work }).some((p) => (p in st.index || p in H) && (H[p] !== st.index[p] || st.index[p] !== st.work[p]));
}

/** Replay one commit on top of HEAD. Returns false when it stopped on conflicts. */
function pick(c: Ctx, id: string, kind: 'cherry-pick' | 'rebase' | 'revert'): boolean {
  const st = c.st;
  const cm = st.objects[id];
  const revert = kind === 'revert';
  const base = revert ? cm.tree : treeOf(st, cm.parents[0]);
  const theirs = revert ? treeOf(st, cm.parents[0]) : cm.tree;
  const label = `${short(id)} (${cm.msg.split('\n')[0]})`;
  const msg = revert ? `Revert "${cm.msg.split('\n')[0]}"\n\nThis reverts commit ${id}.` : cm.msg;
  const before = headTree(st);
  const conflicts = applyMerge(c, base, theirs, revert ? `parent of ${label}` : label, kind);
  if (conflicts.length) {
    if (kind === 'rebase') {
      st.seq!.current = id;
      st.seq!.msg = msg;
    } else st.seq = { kind, msg, theirs: id };
    c.p(`error: could not ${revert ? 'revert' : 'apply'} ${short(id)}... ${cm.msg.split('\n')[0]}`, 'err');
    if (kind === 'rebase') {
      c.p(
        `hint: Resolve all conflicts manually, mark them as resolved with\nhint: "git add/rm <conflicted_files>", then run "git rebase --continue".\nhint: You can instead skip this commit: run "git rebase --skip".\nhint: To abort and get back to the state before "git rebase", run "git rebase --abort".`
      );
      conflictTips(c, '`git rebase --continue`', '`git rebase --abort`');
    } else conflictTips(c, `\`git ${kind} --continue\``, `\`git ${kind} --abort\``);
    c.ev(kind + ':conflict');
    return false;
  }
  if (JSON.stringify(sortTree(st.index)) === JSON.stringify(sortTree(before))) {
    if (kind === 'rebase') c.p(`dropping ${short(id)} ${cm.msg.split('\n')[0]} -- patch contents already upstream`, 'dim');
    else c.fail(`The previous ${kind} is now empty, possibly due to conflict resolution.\n» Thay đổi này đã có sẵn trên HEAD nên không có gì để commit.`);
    return true;
  }
  const nid = makeCommit(st, [headId(st)!], msg, st.index, revert ? author(st) : cm.author);
  setHead(st, nid, `${kind === 'rebase' ? 'rebase (pick)' : kind}: ${msg.split('\n')[0]}`);
  if (kind !== 'rebase') commitSummary(c, nid);
  return true;
}

function cmdCherryPick(c: Ctx, args: string[], kind: 'cherry-pick' | 'revert') {
  const st = c.st;
  const o = parse(c, args, ['--continue', '--abort', '--skip', '--no-edit'], ['-m']);
  if (has(o, '--abort')) {
    if (st.seq?.kind !== kind) c.fail(`error: no ${kind} in progress`);
    hardReset(st, headTree(st));
    st.seq = null;
    return;
  }
  if (has(o, '--continue')) {
    if (st.seq?.kind !== kind) c.fail(`error: no ${kind} in progress`);
    return cmdCommit(c, []);
  }
  if (st.seq) noSeq(c, kind === 'revert' ? 'Reverting' : 'Cherry-picking');
  if (!o.pos.length) c.fail(`usage: git ${kind} <commit>...`);
  for (const r of o.pos) {
    const id = needRev(c, r, `fatal: bad revision '${r}'`);
    if (st.objects[id].parents.length > 1 && !has(o, '-m')) c.fail(`error: commit ${id} is a merge but no -m option was given.\nfatal: ${kind} failed`);
    if (!pick(c, id, kind)) return;
  }
  c.ev(kind);
}

function cmdRebase(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--continue', '--abort', '--skip', '-i'], ['--onto'], { '--interactive': '-i' });
  if (has(o, '-i')) c.fail('» Sandbox chưa hỗ trợ rebase -i (cần editor). Thử `git rebase <branch>` hoặc `git reset --soft HEAD~n` để gộp commit.');
  const finish = () => {
    const s = st.seq!;
    const id = headId(st)!;
    st.branches[s.branch!] = id;
    st.head = { branch: s.branch! };
    logRef(st, id, `rebase (finish): returning to refs/heads/${s.branch}`);
    st.seq = null;
    c.p(`Successfully rebased and updated refs/heads/${s.branch}.`, 'green');
    c.ev('rebase');
  };
  const runTodo = () => {
    const s = st.seq!;
    while (s.todo!.length) {
      const id = s.todo!.shift()!;
      if (!pick(c, id, 'rebase')) return;
    }
    finish();
  };
  if (has(o, '--abort')) {
    if (st.seq?.kind !== 'rebase') c.fail('fatal: No rebase in progress?');
    const s = st.seq;
    st.branches[s.branch!] = s.origHead!;
    st.head = { branch: s.branch! };
    hardReset(st, treeOf(st, s.origHead));
    logRef(st, s.origHead!, `rebase (abort): returning to refs/heads/${s.branch}`);
    st.seq = null;
    return;
  }
  if (has(o, '--continue', '--skip')) {
    if (st.seq?.kind !== 'rebase') c.fail('fatal: No rebase in progress?');
    if (has(o, '--skip')) {
      hardReset(st, headTree(st));
    } else {
      if (st.unmerged.length) c.fail('error: you must edit all merge conflicts and then\nmark them as resolved using git add\n' + st.unmerged.map((p) => `U\t${p}`).join('\n'));
      const cur = st.seq.current ? st.objects[st.seq.current] : undefined;
      if (JSON.stringify(sortTree(st.index)) !== JSON.stringify(sortTree(headTree(st)))) {
        const nid = makeCommit(st, [headId(st)!], st.seq.msg, st.index, cur?.author || author(st));
        setHead(st, nid, `rebase (continue): ${st.seq.msg.split('\n')[0]}`);
        st.work = { ...st.work };
      }
    }
    st.seq.current = undefined;
    st.unmerged = [];
    return runTodo();
  }
  if (st.seq) noSeq(c, 'Rebasing');
  const br = headBranch(st);
  if (!br) c.fail('» Sandbox chỉ hỗ trợ rebase khi đang đứng trên một branch.');
  let upRev = o.pos[0];
  if (!upRev) {
    const up = st.upstream[br];
    if (!up) c.fail('There is no tracking information for the current branch.\nPlease specify which branch you want to rebase against.');
    upRev = 'origin/' + up;
  }
  const upstream = needRev(c, upRev, `fatal: invalid upstream '${upRev}'`);
  const onto = val(o, '--onto') ? needRev(c, val(o, '--onto')!) : upstream;
  if (localDirty(st)) c.fail('error: cannot rebase: You have unstaged changes.\nerror: Please commit or stash them.');
  const hid = headId(st)!;
  if (isAncestor(st, onto, hid) && onto === upstream) {
    c.p(`Current branch ${br} is up to date.`);
    return;
  }
  const ex = ancestors(st, upstream);
  const todo = reachable(st, [hid])
    .filter((x) => !ex.has(x) && st.objects[x].parents.length < 2)
    .reverse();
  st.seq = { kind: 'rebase', msg: '', onto, todo, branch: br, origHead: hid };
  const bad = moveTree(st, headTree(st), treeOf(st, onto));
  if (bad) {
    st.seq = null;
    moveProblem(c, bad, 'checkout', 'rebase');
  }
  st.head = { detached: onto };
  logRef(st, onto, `rebase (start): checkout ${upRev}`);
  c.ev('rebase:start');
  runTodo();
}

// ---------- reset ----------

function cmdReset(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--soft', '--mixed', '--hard', '-q', '--merge', '--keep'], []);
  const mode = has(o, '--soft') ? 'soft' : has(o, '--hard') ? 'hard' : 'mixed';
  let rev = 'HEAD';
  let paths = [...o.after];
  for (const a of o.pos) {
    if (rev === 'HEAD' && resolve(st, a) && !paths.length) rev = a;
    else paths.push(a);
  }
  const target = needRev(c, rev);
  if (paths.length) {
    if (mode !== 'mixed') c.fail(`fatal: Cannot do ${mode} reset with paths.`);
    const src = treeOf(st, target);
    for (const spec of paths) {
      const hits = Object.keys({ ...src, ...st.index }).filter((p) => matchSpec(spec, p));
      if (!hits.length) c.fail(`error: pathspec '${spec}' did not match any file(s) known to git`);
      for (const p of hits) {
        setP(st.index, p, src[p]);
        st.unmerged = st.unmerged.filter((u) => u !== p);
      }
    }
    unstagedAfter(c);
    c.ev('restore:staged');
    return;
  }
  const old = headId(st)!;
  const tree = treeOf(st, target);
  if (mode === 'hard') {
    const lostWork = localDirty(st);
    hardReset(st, tree);
    setHead(st, target, `reset: moving to ${rev}`);
    c.p(`HEAD is now at ${short(target)} ${st.objects[target].msg.split('\n')[0]}`);
    if (lostWork) c.tip('Mọi thay đổi chưa commit vừa bị xoá VĨNH VIỄN (reflog không cứu được thứ chưa từng commit).');
    if (old !== target && !isAncestor(st, old, target)) c.tip(`Commit ${short(old)} giờ không còn branch nào trỏ tới. Lỡ tay? \`git reflog\` rồi \`git reset --hard ${short(old)}\` để lấy lại.`);
    c.ev('reset:hard');
    if (!Object.values(st.branches).some((t) => ancestors(st, t).has(old))) c.ev('reset:lost:' + old);
  } else {
    if (mode === 'mixed') {
      const H = headTree(st);
      for (const p of Object.keys({ ...H, ...st.index, ...tree })) {
        if (p in st.index || p in H || p in tree) setP(st.index, p, tree[p]);
      }
    }
    setHead(st, target, `reset: moving to ${rev}`);
    st.unmerged = [];
    if (mode === 'mixed') unstagedAfter(c);
    c.ev('reset:' + mode);
    if (old !== target) c.tip(mode === 'soft' ? 'reset --soft: HEAD lùi lại, thay đổi của các commit bị bỏ vẫn nằm trong staging (sẵn sàng commit lại).' : 'reset --mixed: HEAD lùi lại, thay đổi được giữ trong working directory nhưng đã bỏ stage.');
  }
  st.seq = null;
}

function unstagedAfter(c: Ctx) {
  const fs = fileStates(c.st);
  const un = Object.keys(fs).filter((p) => fs[p].unstaged).sort();
  if (un.length) {
    c.p('Unstaged changes after reset:');
    for (const p of un) c.p(`${fs[p].unstaged === 'deleted' ? 'D' : 'M'}\t${p}`);
  }
}

// ---------- stash ----------

function cmdStash(c: Ctx, args: string[]) {
  const st = c.st;
  const sub = args[0] && !args[0].startsWith('-') ? args[0] : 'push';
  const rest = args[0] && !args[0].startsWith('-') ? args.slice(1) : args;
  const pickN = (a?: string) => {
    const m = a ? /^(?:stash@\{)?(\d+)\}?$/.exec(a) : null;
    const n = m ? Number(m[1]) : 0;
    if (!st.stash[n]) c.fail(st.stash.length ? `error: stash@{${n}} is not a valid reference` : 'No stash entries found.');
    return n;
  };
  if (sub === 'push' || sub === 'save') {
    const o = parse(c, rest, ['-u', '-k'], ['-m'], { '--include-untracked': '-u', '--message': '-m', '--keep-index': '-k' });
    if (st.seq) noSeq(c, 'Stashing');
    const H = headTree(st);
    const tracked = Object.keys({ ...H, ...st.index });
    const fs = fileStates(st);
    const untracked = has(o, '-u') ? Object.keys(fs).filter((p) => fs[p].untracked) : [];
    if (!localDirty(st) && !untracked.length) {
      c.p('No local changes to save');
      if (Object.values(fs).some((s) => s.untracked)) c.tip('File untracked không được stash mặc định. Dùng `git stash -u` nếu muốn cất cả chúng.');
      return;
    }
    const hid = headId(st)!;
    const br = headBranch(st) || '(no branch)';
    const msg = val(o, '-m') || (sub === 'save' ? o.pos.join(' ') : '');
    const label = msg ? `On ${br}: ${msg}` : `WIP on ${br}: ${short(hid)} ${st.objects[hid].msg.split('\n')[0]}`;
    const work: Tree = {};
    for (const p of tracked) setP(work, p, st.work[p]);
    const un: Tree = {};
    for (const p of untracked) un[p] = st.work[p];
    st.stash.unshift({ msg: label, base: hid, index: { ...st.index }, work: { ...work, ...un } });
    hardReset(st, H);
    for (const p of untracked) delete st.work[p];
    c.p(`Saved working directory and index state ${label}`);
    c.ev('stash:push');
    return;
  }
  if (sub === 'list') {
    st.stash.forEach((s, i) => c.segs({ t: `stash@{${i}}`, c: 'yellow' }, { t: ': ' + s.msg }));
    return;
  }
  if (sub === 'drop') {
    const n = pickN(rest[0]);
    const s = st.stash.splice(n, 1)[0];
    c.p(`Dropped stash@{${n}} (${hashId(s.msg + s.base)})`);
    return;
  }
  if (sub === 'clear') {
    st.stash = [];
    return;
  }
  if (sub === 'show') {
    const o = parse(c, rest, ['-p', '--stat'], [], { '--patch': '-p' });
    const n = pickN(o.pos[0]);
    const s = st.stash[n];
    printDiff(c, treeOf(st, s.base), s.work, [], has(o, '-p') ? 'patch' : 'stat');
    return;
  }
  if (sub === 'pop' || sub === 'apply') {
    const n = pickN(rest[0]);
    const s = st.stash[n];
    if (st.seq) noSeq(c, 'Applying a stash');
    const B = treeOf(st, s.base);
    const H = headTree(st);
    const changed = Object.keys({ ...B, ...s.work, ...s.index }).filter((p) => s.work[p] !== B[p] || s.index[p] !== B[p]);
    const blocked = changed.filter((p) => {
      if (H[p] === B[p]) return (st.work[p] !== H[p] && st.work[p] !== s.work[p]) || st.index[p] !== H[p];
      return st.work[p] !== H[p] || st.index[p] !== H[p];
    });
    if (blocked.length) {
      c.p('error: Your local changes to the following files would be overwritten by merge:', 'err');
      for (const p of blocked) c.p(`\t${p}`, 'err');
      c.p('Please commit your changes or stash them before you merge.\nAborting\nThe stash entry is kept in case you need it again.', 'err');
      throw new Fail('stash');
    }
    const conflicts: string[] = [];
    for (const p of changed) {
      const W = s.work[p];
      if (H[p] === B[p]) {
        setP(st.work, p, W);
        if (B[p] === undefined && s.index[p] !== undefined) setP(st.index, p, s.index[p]);
      } else {
        const m = merge3(B[p], H[p], W, 'Updated upstream', 'Stashed changes');
        setP(st.work, p, m.text);
        if (m.conflict) {
          conflicts.push(p);
          c.p(`Auto-merging ${p}\nCONFLICT (content): Merge conflict in ${p}`, 'err');
        }
      }
    }
    st.unmerged = [...new Set([...st.unmerged, ...conflicts])];
    if (conflicts.length) {
      c.p('The stash entry is kept in case you need it again.');
      c.tip('Sửa conflict trong file rồi `git add`. Sau đó tự `git stash drop` vì stash chưa bị xoá.');
      return;
    }
    const br = headBranch(st);
    if (br) c.p(`On branch ${br}`);
    const fs = fileStates(st);
    const un = Object.keys(fs).filter((p) => fs[p].unstaged || fs[p].staged);
    if (un.length) {
      c.p('Changes not staged for commit:');
      for (const p of un) c.p(`\tmodified:   ${p}`, 'red');
    }
    if (sub === 'pop') {
      st.stash.splice(n, 1);
      c.p(`Dropped refs/stash@{${n}} (${hashId(s.msg + s.base)})`);
    }
    c.ev('stash:' + sub);
    return;
  }
  c.fail(`error: unknown subcommand: ${sub}\n» Dùng: git stash, stash list, stash pop, stash apply, stash drop, stash show`);
}

// ---------- remote: fetch / pull / push ----------

function cmdFetch(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-p', '--all', '-v'], [], { '--prune': '-p', '--verbose': '-v' });
  if (o.pos[0] && o.pos[0] !== 'origin') c.fail(`fatal: '${o.pos[0]}' does not appear to be a git repository\nfatal: Could not read from remote repository.`);
  doFetch(c, has(o, '-p'));
}

function doFetch(c: Ctx, prune = false) {
  const st = c.st;
  const lines: Seg[][] = [];
  for (const [b, id] of Object.entries(st.remote).sort()) {
    const old = st.tracking[b];
    if (old === id) continue;
    if (!old) lines.push([{ t: ` * [new branch]      ${b.padEnd(10)} -> ` }, { t: 'origin/' + b, c: 'red' }]);
    else if (isAncestor(st, old, id)) lines.push([{ t: `   ${short(old)}..${short(id)}  ${b.padEnd(10)} -> ` }, { t: 'origin/' + b, c: 'red' }]);
    else lines.push([{ t: ` + ${short(old)}...${short(id)} ${b.padEnd(10)} -> ` }, { t: 'origin/' + b, c: 'red' }, { t: '  (forced update)' }]);
    st.tracking[b] = id;
  }
  if (prune)
    for (const b of Object.keys(st.tracking))
      if (!st.remote[b]) {
        lines.push([{ t: ` - [deleted]         (none)     -> origin/${b}` }]);
        delete st.tracking[b];
      }
  if (lines.length) {
    c.p(`From ${REMOTE_URL}`);
    for (const l of lines) c.segs(...l);
  }
  c.ev('fetch');
  return lines.length;
}

function cmdPull(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--rebase', '--no-rebase', '--ff-only', '-r'], [], { '-r': '--rebase' });
  if (st.seq) noSeq(c, 'Pulling');
  const br = headBranch(st);
  if (!br) c.fail('You are not currently on a branch.\nPlease specify which branch you want to merge with.');
  if (o.pos[0] && o.pos[0] !== 'origin') c.fail(`fatal: '${o.pos[0]}' does not appear to be a git repository`);
  const up = o.pos[1] || st.upstream[br];
  doFetch(c);
  if (!up) {
    c.p(
      `There is no tracking information for the current branch.\nPlease specify which branch you want to merge with.\nSee git-pull(1) for details.\n\n    git pull <remote> <branch>\n\nIf you wish to set tracking information for this branch you can do so with:\n\n    git branch --set-upstream-to=origin/<branch> ${br}\n`
    );
    throw new Fail('no upstream');
  }
  if (!st.tracking[up]) c.fail(`fatal: couldn't find remote ref ${up}`);
  const theirs = st.tracking[up];
  const ours = st.branches[br];
  if (isAncestor(st, theirs, ours)) {
    c.p('Already up to date.');
    c.ev('pull');
    return;
  }
  const ff = isAncestor(st, ours, theirs);
  const mode = has(o, '--rebase') ? 'rebase' : has(o, '--no-rebase') ? 'merge' : has(o, '--ff-only') ? 'ff' : st.config['pull.rebase'] === 'true' ? 'rebase' : st.config['pull.rebase'] === 'false' ? 'merge' : st.config['pull.ff'] === 'only' ? 'ff' : null;
  if (!ff && mode === null) {
    c.p(
      `hint: You have divergent branches and need to specify how to reconcile them.\nhint: You can do so by running one of the following commands sometime before\nhint: your next pull:\nhint:\nhint:   git config pull.rebase false  # merge\nhint:   git config pull.rebase true   # rebase\nhint:   git config pull.ff only       # fast-forward only\nhint:\nhint: You can replace "git config" with "git config --global" to set a default\nhint: preference for all repositories. You can also pass --rebase, --no-rebase,\nhint: or --ff-only on the command line to override the configured default per\nhint: invocation.\nfatal: Need to specify how to reconcile divergent branches.`,
      'err'
    );
    c.tip('Local và origin đều có commit mới (diverged). Chọn: `git pull --no-rebase` (tạo merge commit) hoặc `git pull --rebase` (xếp commit của bạn lên trên). Người mới nên dùng --no-rebase.');
    throw new Fail('diverged');
  }
  if (!ff && mode === 'ff') c.fail('fatal: Not possible to fast-forward, aborting.');
  if (!ff && mode === 'rebase') {
    cmdRebase(c, ['origin/' + up]);
  } else mergeRev(c, 'origin/' + up, { msg: `Merge branch '${up}' of ${REMOTE_URL}${br !== 'main' ? ` into ${br}` : ''}`, label: 'origin/' + up });
  c.ev('pull');
}

function cmdPush(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-u', '-f', '--force-with-lease', '-d', '--tags', '--all'], [], { '--set-upstream': '-u', '--force': '-f', '--delete': '-d' });
  const remoteName = o.pos[0];
  if (remoteName && remoteName !== 'origin') c.fail(`fatal: '${remoteName}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.`);
  const br = headBranch(st);
  if (has(o, '--tags')) {
    c.p(`To ${REMOTE_URL}`);
    for (const t of Object.keys(st.tags).sort()) c.p(` * [new tag]         ${t} -> ${t}`);
    return;
  }
  let refspec = o.pos[1];
  if (!refspec) {
    if (!br) c.fail('fatal: You are not currently on a branch.\nTo push the history leading to the current (detached HEAD)\nstate now, use\n\n    git push origin HEAD:<name-of-remote-branch>\n');
    if (!st.upstream[br] && !has(o, '-u') && st.config['push.autoSetupRemote'] !== 'true') {
      c.p(
        `fatal: The current branch ${br} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin ${br}\n\nTo have this happen automatically for branches without a tracking\nupstream, see 'push.autoSetupRemote' in 'git help config'.\n`,
        'err'
      );
      c.tip(`Branch mới tạo chưa có trên server. Lần đầu dùng \`git push -u origin ${br}\`, các lần sau chỉ cần \`git push\`.`);
      throw new Fail('no upstream');
    }
    refspec = br;
  }
  let [src, dst] = refspec.includes(':') ? refspec.split(':') : [refspec, refspec];
  if (src === 'HEAD') src = br || 'HEAD';
  if (!refspec.includes(':') && src === 'HEAD') c.fail('» Dùng: git push origin HEAD:<tên-branch>');
  if (!refspec.includes(':') && st.upstream[src] && !o.pos[1]) dst = st.upstream[src];
  if (has(o, '-d')) {
    if (!st.remote[dst]) c.fail(`error: unable to delete '${dst}': remote ref does not exist`);
    delete st.remote[dst];
    delete st.tracking[dst];
    c.p(`To ${REMOTE_URL}\n - [deleted]         ${dst}`);
    c.ev('push:delete');
    return;
  }
  const L = resolve(st, src);
  if (!L) c.fail(`error: src refspec ${src} does not match any\nerror: failed to push some refs to '${REMOTE_URL}'`);
  const R = st.remote[dst];
  const force = has(o, '-f');
  const lease = has(o, '--force-with-lease');
  const done = (line: Seg[]) => {
    c.p(`To ${REMOTE_URL}`);
    c.segs(...line);
    st.remote[dst] = L;
    st.tracking[dst] = L;
    if (has(o, '-u') && st.branches[src]) {
      st.upstream[src] = dst;
      c.p(`branch '${src}' set up to track 'origin/${dst}'.`);
    }
  };
  if (R === L) {
    c.p('Everything up-to-date');
    if (has(o, '-u') && st.branches[src]) {
      st.upstream[src] = dst;
      c.p(`branch '${src}' set up to track 'origin/${dst}'.`);
    }
    return;
  }
  if (!R) {
    done([{ t: ` * [new branch]      ${src} -> ${dst}` }]);
    c.ev('push');
    return;
  }
  if (isAncestor(st, R, L)) {
    done([{ t: `   ${short(R)}..${short(L)}  ${src} -> ${dst}` }]);
    c.ev('push');
    return;
  }
  if (lease && st.tracking[dst] !== R) {
    c.p(`To ${REMOTE_URL}`);
    c.p(` ! [rejected]        ${src} -> ${dst} (stale info)\nerror: failed to push some refs to '${REMOTE_URL}'`, 'err');
    c.tip('--force-with-lease từ chối vì trên server có commit bạn chưa thấy (của đồng đội). Đây chính là lý do nên dùng nó thay cho --force: nó không đè mất việc của người khác.');
    c.ev('push:rejected');
    throw new Fail('lease');
  }
  if (force || lease) {
    done([{ t: ` + ${short(R)}...${short(L)} ${src} -> ${dst} (forced update)` }]);
    const lost = [...ancestors(st, R)].filter((x) => !ancestors(st, L).has(x));
    if (lost.length) c.tip(`Force push đã xoá ${lost.length} commit khỏi origin/${dst}. Nếu đồng đội đã dựa trên chúng, lịch sử của họ sẽ lệch. Chỉ force push branch của riêng bạn.`);
    c.ev('push:force');
    return;
  }
  const fetchFirst = !knownLocally(st, R);
  c.p(`To ${REMOTE_URL}`);
  c.p(` ! [rejected]        ${src} -> ${dst} (${fetchFirst ? 'fetch first' : 'non-fast-forward'})\nerror: failed to push some refs to '${REMOTE_URL}'`, 'err');
  c.p(
    fetchFirst
      ? "hint: Updates were rejected because the remote contains work that you do not\nhint: have locally. This is usually caused by another repository pushing to\nhint: the same ref. If you want to integrate the remote changes, use\nhint: 'git pull' before pushing again.\nhint: See the 'Note about fast-forwards' in 'git push --help' for details."
      : "hint: Updates were rejected because the tip of your current branch is behind\nhint: its remote counterpart. If you want to integrate the remote changes,\nhint: use 'git pull' before pushing again.\nhint: See the 'Note about fast-forwards' in 'git push --help' for details.",
    'err'
  );
  c.tip('Server có commit mà bạn chưa có. Đừng `--force`! Làm đúng: `git pull` (gộp việc của đồng đội vào), giải quyết conflict nếu có, rồi `git push` lại.');
  c.ev('push:rejected');
  throw new Fail('rejected');
}

// ---------- misc git ----------

function cmdTag(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['-d', '-l', '-a', '-f'], ['-m']);
  if (has(o, '-d')) {
    for (const t of o.pos) {
      if (!st.tags[t]) c.fail(`error: tag '${t}' not found.`);
      c.p(`Deleted tag '${t}' (was ${short(st.tags[t])})`);
      delete st.tags[t];
    }
    return;
  }
  if (!o.pos.length || has(o, '-l')) {
    for (const t of Object.keys(st.tags).sort()) c.p(t);
    return;
  }
  const [name, rev] = o.pos;
  if (st.tags[name] && !has(o, '-f')) c.fail(`fatal: tag '${name}' already exists`);
  st.tags[name] = needRev(c, rev || 'HEAD');
  c.ev('tag');
}

function cmdReflog(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, [], ['-n']);
  const n = val(o, '-n') ? Number(val(o, '-n')) : 30;
  st.reflog.slice(0, n).forEach((r, i) => c.segs({ t: short(r.id), c: 'yellow' }, ...decorations(st, r.id), { t: ` HEAD@{${i}}: ${r.msg}` }));
  c.ev('reflog');
}

function cmdConfig(c: Ctx, args: string[]) {
  const st = c.st;
  const o = parse(c, args, ['--global', '--local', '-l', '--unset'], [], { '--list': '-l' });
  if (has(o, '-l')) {
    for (const [k, v] of Object.entries(st.config)) c.p(`${k}=${v}`);
    c.p(`remote.origin.url=${REMOTE_URL}`);
    return;
  }
  const [k, v] = o.pos;
  if (!k) c.fail('usage: git config [<options>] <name> [<value>]');
  if (has(o, '--unset')) {
    delete st.config[k];
    return;
  }
  if (v === undefined) {
    if (k === 'remote.origin.url') c.p(REMOTE_URL);
    else if (st.config[k] !== undefined) c.p(st.config[k]);
    else throw new Fail('unset');
    return;
  }
  st.config[k] = v;
}

function cmdRemote(c: Ctx, args: string[]) {
  const o = parse(c, args, ['-v'], [], { '--verbose': '-v' });
  if (o.pos[0] === 'add') c.fail('error: remote origin already exists.\n» Sandbox chỉ có một remote là origin.');
  if (o.pos[0] === 'show') {
    c.p(`* remote origin\n  Fetch URL: ${REMOTE_URL}\n  Push  URL: ${REMOTE_URL}\n  HEAD branch: main\n  Remote branches:`);
    for (const b of Object.keys(c.st.remote).sort()) c.p(`    ${b.padEnd(16)} ${c.st.tracking[b] ? 'tracked' : 'new (next fetch will store in remotes/origin)'}`);
    return;
  }
  if (has(o, '-v')) c.p(`origin\t${REMOTE_URL} (fetch)\norigin\t${REMOTE_URL} (push)`);
  else c.p('origin');
}

const GIT_HELP: [string, string][] = [
  ['status [-s]', 'xem trạng thái working dir và staging'],
  ['add <file|.|-A>', 'đưa thay đổi vào staging area'],
  ['restore [--staged] <file>', 'bỏ thay đổi / bỏ stage'],
  ['rm [--cached] <file>', 'xoá file khỏi repo'],
  ['mv <a> <b>', 'đổi tên file'],
  ['commit -m "msg" [-a] [--amend]', 'tạo commit từ staging'],
  ['diff [--staged] [rev] [rev]', 'xem khác biệt'],
  ['log [--oneline] [--graph] [--all]', 'xem lịch sử'],
  ['show [rev] | show rev:file', 'xem một commit / một file ở commit'],
  ['branch [-a] [-vv] [-d] [name]', 'liệt kê / tạo / xoá branch'],
  ['switch [-c] <branch>', 'chuyển / tạo branch'],
  ['checkout <branch|commit> | -b | -- <file>', 'lệnh cũ, làm được nhiều việc'],
  ['merge <branch> [--no-ff] [--abort]', 'gộp branch'],
  ['rebase <branch> [--continue|--abort]', 'xếp commit lên branch khác'],
  ['cherry-pick <commit>', 'chép một commit sang branch hiện tại'],
  ['revert <commit>', 'tạo commit đảo ngược (an toàn với commit đã push)'],
  ['reset [--soft|--mixed|--hard] <rev>', 'dời HEAD (cẩn thận với --hard)'],
  ['stash [-u] | list | pop | apply | drop', 'cất tạm thay đổi'],
  ['fetch [--prune]', 'tải commit mới từ origin (không merge)'],
  ['pull [--rebase|--no-rebase]', 'fetch + merge'],
  ['push [-u] [--force-with-lease] [origin <branch>]', 'đẩy commit lên origin'],
  ['remote -v', 'xem remote'],
  ['tag [name] [rev]', 'đánh dấu phiên bản'],
  ['reflog', 'nhật ký HEAD, dùng để cứu commit'],
  ['config <key> <value>', 'vd pull.rebase false, user.name "Tên"'],
];

function cmdGitHelp(c: Ctx) {
  c.p('Các lệnh git sandbox hỗ trợ:', 'bold');
  for (const [k, v] of GIT_HELP) c.segs({ t: '  git ' + k.padEnd(44), c: 'cyan' }, { t: v, c: 'dim' });
}

const GIT_CMDS = ['status', 'add', 'restore', 'rm', 'mv', 'commit', 'diff', 'log', 'show', 'branch', 'switch', 'checkout', 'merge', 'rebase', 'cherry-pick', 'revert', 'reset', 'stash', 'fetch', 'pull', 'push', 'remote', 'tag', 'reflog', 'config', 'help', 'init', 'clone', 'version'];
export const COMPLETE_GIT = GIT_CMDS;

function lev(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function git(c: Ctx, args: string[]) {
  const [sub, ...rest] = args;
  if (!sub || sub === '--help' || sub === 'help' || sub === '-h') return cmdGitHelp(c);
  if (sub === '--version' || sub === 'version') return c.p('git version 2.47.0 (sandbox)');
  c.ev('git:' + sub);
  switch (sub) {
    case 'status':
      return cmdStatus(c, rest);
    case 'add':
      return cmdAdd(c, rest);
    case 'rm':
      return cmdRm(c, rest);
    case 'mv':
      return cmdMv(c, rest);
    case 'restore':
      return cmdRestore(c, rest);
    case 'commit':
      return cmdCommit(c, rest);
    case 'diff':
      return void cmdDiff(c, rest);
    case 'log':
      return cmdLog(c, rest);
    case 'show':
      return cmdShow(c, rest);
    case 'branch':
      return cmdBranch(c, rest);
    case 'switch':
      return cmdSwitch(c, rest);
    case 'checkout':
      return cmdCheckout(c, rest);
    case 'merge':
      return cmdMerge(c, rest);
    case 'rebase':
      return cmdRebase(c, rest);
    case 'cherry-pick':
      return cmdCherryPick(c, rest, 'cherry-pick');
    case 'revert':
      return cmdCherryPick(c, rest, 'revert');
    case 'reset':
      return cmdReset(c, rest);
    case 'stash':
      return cmdStash(c, rest);
    case 'fetch':
      return cmdFetch(c, rest);
    case 'pull':
      return cmdPull(c, rest);
    case 'push':
      return cmdPush(c, rest);
    case 'remote':
      return cmdRemote(c, rest);
    case 'tag':
      return cmdTag(c, rest);
    case 'reflog':
      return cmdReflog(c, rest);
    case 'config':
      return cmdConfig(c, rest);
    case 'init':
    case 'clone':
      return c.fail(`» Sandbox đã là một repo clone sẵn từ origin. Muốn làm lại từ đầu thì bấm nút "Reset sandbox".`);
  }
  const best = GIT_CMDS.map((x) => [x, lev(sub, x)] as const).sort((a, b) => a[1] - b[1])[0];
  c.p(`git: '${sub}' is not a git command. See 'git --help'.`, 'err');
  if (best && best[1] <= 2) c.p(`\nThe most similar command is\n\t${best[0]}`, 'err');
  throw new Fail('unknown');
}

// ---------- shell ----------

function dirsOf(st: State): Set<string> {
  const d = new Set<string>();
  for (const p of Object.keys(st.work)) {
    const parts = p.split('/');
    for (let k = 1; k < parts.length; k++) d.add(parts.slice(0, k).join('/'));
  }
  return d;
}

function cmdLs(c: Ctx, args: string[]) {
  const st = c.st;
  const all = args.some((a) => /^-\w*a/.test(a));
  const target = (args.find((a) => !a.startsWith('-')) || '.').replace(/^\.\/?/, '').replace(/\/$/, '');
  const dirs = dirsOf(st);
  if (target && st.work[target] !== undefined) return c.p(target);
  if (target && !dirs.has(target)) c.fail(`ls: ${target}: No such file or directory`);
  const prefix = target ? target + '/' : '';
  const names = new Set<string>();
  for (const p of Object.keys(st.work)) if (p.startsWith(prefix)) names.add(p.slice(prefix.length).split('/')[0]);
  const items = [...names].filter((n) => all || !n.startsWith('.')).sort();
  const segs: Seg[] = [];
  if (all) segs.push({ t: '.git/', c: 'blue' }, { t: '  ' });
  for (const n of items) {
    const isDir = dirs.has(prefix + n);
    segs.push({ t: n + (isDir ? '/' : ''), c: isDir ? 'blue' : undefined }, { t: '  ' });
  }
  c.segs(...segs);
  if (all) c.tip('.git/ là nơi Git cất toàn bộ lịch sử (commit, branch, staging). Xoá nó = mất hết lịch sử.');
}

function cmdTree(c: Ctx) {
  const paths = Object.keys(c.st.work).sort();
  c.p('.', 'blue');
  for (const p of paths) {
    const depth = p.split('/').length - 1;
    c.p('  '.repeat(depth) + '├─ ' + p.split('/').pop());
  }
}

function readFile(c: Ctx, p: string) {
  const v = c.st.work[p.replace(/^\.\//, '')];
  if (v === undefined) c.fail(dirsOf(c.st).has(p.replace(/\/$/, '')) ? `cat: ${p}: Is a directory` : `cat: ${p}: No such file or directory`);
  return v;
}

/** Commit pushed to origin/main by a simulated teammate. */
export function teammatePush(st: State): string {
  const R = st.remote.main;
  st.teammate++;
  const tree = { ...treeOf(st, R) };
  const n = st.teammate;
  const readme = tree['README.md'] ?? '';
  tree['README.md'] = readme.match(/^Version: .*$/m) ? readme.replace(/^Version: .*$/m, `Version: 1.${n + 1} (teammate)`) : readme + `\nVersion: 1.${n + 1} (teammate)\n`;
  const notes = tree['docs/CHANGELOG.md'] ?? '# Changelog\n';
  tree['docs/CHANGELOG.md'] = notes + `- 1.${n + 1}: teammate cập nhật version\n`;
  const id = makeCommit(st, [R], `Release 1.${n + 1} (from teammate)`, tree, MATE);
  st.remote.main = id;
  return id;
}

function shellHelp(c: Ctx) {
  c.p('Terminal sandbox: một repo Java giả lập, chạy hoàn toàn trên trình duyệt.', 'bold');
  c.p('');
  c.p('Lệnh shell:', 'bold');
  const sh: [string, string][] = [
    ['ls [-a] [dir]', 'liệt kê file'],
    ['tree', 'xem toàn bộ cây file'],
    ['cat <file>', 'in nội dung file'],
    ['edit <file>', 'mở file trong editor (hoặc click file bên trái)'],
    ['echo "text" > file', 'ghi đè file (>> để thêm vào cuối)'],
    ['touch <file> / rm <file> / mv a b', 'tạo / xoá / đổi tên file'],
    ['teammate push', 'giả lập đồng đội push 1 commit lên origin/main'],
    ['clear', 'xoá màn hình (Ctrl+L)'],
  ];
  for (const [k, v] of sh) c.segs({ t: '  ' + k.padEnd(34), c: 'cyan' }, { t: v, c: 'dim' });
  c.p('');
  cmdGitHelp(c);
  c.p('');
  c.p('Mẹo: ↑/↓ để gọi lại lệnh cũ, Tab để tự hoàn thành, nối lệnh bằng &&.', 'dim');
}

function shell(c: Ctx, argv: string[], redirect?: { op: '>' | '>>'; file: string }) {
  const st = c.st;
  const [cmd, ...args] = argv;
  if (redirect && cmd !== 'echo' && cmd !== 'cat' && cmd !== 'printf') c.fail(`» Sandbox chỉ hỗ trợ chuyển hướng với echo/cat.`);
  switch (cmd) {
    case 'git':
      return git(c, args);
    case 'help':
    case '?':
      return shellHelp(c);
    case 'clear':
    case 'cls':
      c.clear = true;
      return;
    case 'pwd':
      return c.p('/home/student/oop-demo');
    case 'whoami':
      return c.p('student');
    case 'ls':
    case 'dir':
    case 'll':
      return cmdLs(c, cmd === 'll' ? ['-la', ...args] : args);
    case 'tree':
      return cmdTree(c);
    case 'cat': {
      if (!args.length) c.fail('cat: missing file operand');
      const text = args.map((a) => readFile(c, a)).join('');
      if (redirect) return writeFile(c, redirect, text);
      return c.p(text.replace(/\n$/, ''));
    }
    case 'echo':
    case 'printf': {
      const e = args[0] === '-e' || cmd === 'printf';
      const parts = args[0] === '-e' || args[0] === '-n' ? args.slice(1) : args;
      let text = parts.join(' ');
      if (e) text = text.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
      if (cmd === 'echo' && args[0] !== '-n') text += '\n';
      if (redirect) return writeFile(c, redirect, text);
      return c.p(text.replace(/\n$/, ''));
    }
    case 'touch':
      for (const a of args) if (st.work[a] === undefined) st.work[a] = '';
      return;
    case 'mkdir':
      return c.tip('Git không theo dõi thư mục rỗng nên sandbox không có thư mục rỗng. Tạo file bên trong là đủ, vd `touch docs/a.md`.');
    case 'rm': {
      const rec = args.some((a) => /^-\w*r/.test(a));
      const targets = args.filter((a) => !a.startsWith('-'));
      if (!targets.length) c.fail('usage: rm [-rf] file ...');
      for (const t of targets) {
        const p = t.replace(/^\.\//, '').replace(/\/$/, '');
        if (p === '.git' || p.startsWith('.git/')) c.fail('» Đừng xoá .git/: đó là toàn bộ lịch sử của repo. (Sandbox chặn lệnh này.)');
        if (st.work[p] !== undefined) delete st.work[p];
        else if (dirsOf(st).has(p)) {
          if (!rec) c.fail(`rm: ${t}: is a directory`);
          for (const k of Object.keys(st.work)) if (k.startsWith(p + '/')) delete st.work[k];
        } else if (!args.some((a) => /^-\w*f/.test(a))) c.fail(`rm: ${t}: No such file or directory`);
      }
      return;
    }
    case 'mv': {
      const [a, b] = args.filter((x) => !x.startsWith('-'));
      if (!a || !b) c.fail('usage: mv source target');
      const v = readFile(c, a);
      const dest = dirsOf(st).has(b.replace(/\/$/, '')) ? `${b.replace(/\/$/, '')}/${a.split('/').pop()}` : b;
      st.work[dest] = v;
      delete st.work[a];
      return;
    }
    case 'edit':
    case 'code':
    case 'nano':
    case 'vim':
    case 'vi':
    case 'open': {
      if (!args[0]) c.fail(`usage: ${cmd} <file>`);
      if (dirsOf(st).has(args[0].replace(/\/$/, ''))) c.fail(`${cmd}: ${args[0]}: Is a directory`);
      c.open = args[0].replace(/^\.\//, '');
      if (cmd === 'vim' || cmd === 'vi' || cmd === 'nano') c.tip(`Mở ${c.open} trong editor phía trên. Sửa xong bấm Lưu (Ctrl+S).`);
      return;
    }
    case 'teammate': {
      const id = teammatePush(st);
      c.segs({ t: '[teammate] ', c: 'magenta' }, { t: `Teammate vừa push ${short(id)} "${st.objects[id].msg}" lên origin/main.` });
      c.tip('Máy bạn chưa biết commit này. `git fetch` để thấy nó, hoặc thử `git push` để xem bị từ chối thế nào.');
      c.ev('teammate');
      return;
    }
    case 'history':
      return;
    case 'cd':
      return c.tip('Sandbox luôn ở thư mục gốc repo (~/oop-demo). Dùng đường dẫn như `src/Main.java`.');
    case 'exit':
      return c.tip('Không thoát được đâu, học tiếp nào 😄');
    case 'sudo':
      return c.fail('student is not in the sudoers file. This incident will be reported.');
  }
  c.p(`bash: ${cmd}: command not found`, 'err');
  c.tip('Gõ `help` để xem lệnh hỗ trợ.');
  throw new Fail('nf');
}

function writeFile(c: Ctx, r: { op: '>' | '>>'; file: string }, text: string) {
  const p = r.file.replace(/^\.\//, '');
  if (p.startsWith('.git')) c.fail('» Đừng ghi vào .git/.');
  if (dirsOf(c.st).has(p)) c.fail(`bash: ${r.file}: Is a directory`);
  c.st.work[p] = r.op === '>>' ? (c.st.work[p] ?? '') + text : text;
}

// ---------- tokenizer and entry point ----------

type Tok = { t: string; op?: boolean };

export function tokenize(line: string): Tok[] {
  const out: Tok[] = [];
  let cur = '';
  let has = false;
  let q: string | null = null;
  const push = () => {
    if (has) out.push({ t: cur });
    cur = '';
    has = false;
  };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === q) q = null;
      else if (ch === '\\' && q === '"' && i + 1 < line.length && '"\\$`'.includes(line[i + 1])) cur += line[++i];
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      q = ch;
      has = true;
      continue;
    }
    if (ch === '\\' && i + 1 < line.length) {
      cur += line[++i];
      has = true;
      continue;
    }
    if (/\s/.test(ch)) {
      push();
      continue;
    }
    const two = line.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '>>') {
      push();
      out.push({ t: two, op: true });
      i++;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '>') {
      push();
      out.push({ t: ch, op: true });
      continue;
    }
    cur += ch;
    has = true;
  }
  if (q) throw new Error('quote');
  push();
  return out;
}

export function run(state: State, line: string): Result {
  const st: State = structuredClone(state);
  const c = new Ctx(st);
  let ok = true;
  let toks: Tok[];
  try {
    toks = tokenize(line);
  } catch {
    c.p('bash: unexpected EOF while looking for matching quote', 'err');
    return { state, out: c.out, events: [], ok: false };
  }
  // split into commands by && ; ||
  const cmds: { argv: string[]; redirect?: { op: '>' | '>>'; file: string }; sep: string }[] = [];
  let cur: string[] = [];
  let redirect: { op: '>' | '>>'; file: string } | undefined;
  let pendingRedirect: '>' | '>>' | null = null;
  const flush = (sep: string) => {
    if (cur.length) cmds.push({ argv: cur, redirect, sep });
    cur = [];
    redirect = undefined;
  };
  for (const t of toks) {
    if (pendingRedirect) {
      if (t.op) {
        c.p(`bash: syntax error near unexpected token \`${t.t}'`, 'err');
        return { state, out: c.out, events: [], ok: false };
      }
      redirect = { op: pendingRedirect, file: t.t };
      pendingRedirect = null;
      continue;
    }
    if (t.op && (t.t === '>' || t.t === '>>')) pendingRedirect = t.t;
    else if (t.op && t.t === '|') {
      c.p('» Sandbox chưa hỗ trợ pipe `|`. Chạy từng lệnh riêng nhé.', 'tip');
      return { state, out: c.out, events: [], ok: false };
    } else if (t.op) flush(t.t);
    else cur.push(t.t);
  }
  flush(';');
  let prevSep = ';';
  for (const cmd of cmds) {
    if (prevSep === '&&' && !ok) break;
    if (prevSep === '||' && ok) {
      prevSep = cmd.sep;
      continue;
    }
    try {
      shell(c, cmd.argv, cmd.redirect);
      ok = true;
    } catch (e) {
      if (!(e instanceof Fail)) {
        c.p(`(lỗi nội bộ của sandbox: ${(e as Error).message})`, 'err');
      }
      ok = false;
    }
    prevSep = cmd.sep;
  }
  return { state: st, out: c.out, events: c.events, open: c.open, clear: c.clear, ok };
}

export function promptInfo(st: State): string {
  const br = headBranch(st) || `(${short(headId(st) || '')}...)`;
  const k = st.seq?.kind;
  const extra = k === 'merge' ? '|MERGING' : k === 'rebase' ? '|REBASE' : k === 'revert' ? '|REVERTING' : k === 'cherry-pick' ? '|CHERRY-PICKING' : '';
  return br + extra;
}
