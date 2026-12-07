'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { COMPLETE_GIT, fileStates, promptInfo, run, shortCode, type Line } from '../lib/gitsim/commands';
import { allTips, layout, reachable } from '../lib/gitsim/graph';
import { MISSIONS } from '../lib/gitsim/missions';
import { headBranch, headId, localRefs, short, type State } from '../lib/gitsim/repo';
import { seed } from '../lib/gitsim/seed';

const KEY = 'git-sandbox-v1';
type Saved = { st: State; events: string[]; history: string[] };
type TermLine = { kind: 'cmd'; prompt: string; text: string } | { kind: 'out'; line: Line };

const WELCOME: TermLine[] = [
  { kind: 'out', line: [{ t: 'Git sandbox: repo Java giả lập, chạy ngay trên trình duyệt. Không có gì bị hỏng thật đâu, cứ vọc thoải mái.', c: 'bold' }] },
  { kind: 'out', line: [{ t: 'Gõ ', c: 'dim' }, { t: 'help', c: 'cyan' }, { t: ' để xem lệnh, hoặc bắt đầu với ', c: 'dim' }, { t: 'git status', c: 'cyan' }, { t: '.', c: 'dim' }] },
];

// ---------- helpers ----------

function resolveMarkers(text: string, mode: 'ours' | 'theirs' | 'both'): string {
  const out: string[] = [];
  let state: 'none' | 'ours' | 'theirs' = 'none';
  for (const l of text.split('\n')) {
    if (l.startsWith('<<<<<<< ')) state = 'ours';
    else if (l === '=======' && state === 'ours') state = 'theirs';
    else if (l.startsWith('>>>>>>> ') && state === 'theirs') state = 'none';
    else if (state === 'none' || (state === 'ours' && mode !== 'theirs') || (state === 'theirs' && mode !== 'ours')) out.push(l);
  }
  return out.join('\n');
}

const CODE_INFO: Record<string, string> = {
  '??': 'untracked: Git chưa theo dõi',
  '!!': 'ignored: bị .gitignore bỏ qua',
  UU: 'conflict: cần sửa rồi git add',
  'A ': 'staged: file mới đã add',
  'M ': 'staged: đã add, chờ commit',
  ' M': 'modified: đã sửa, chưa add',
  MM: 'đã add, rồi lại sửa tiếp (phần sau chưa add)',
  'D ': 'staged: sẽ bị xoá ở commit tới',
  ' D': 'đã xoá trên đĩa, chưa add',
  AM: 'file mới đã add, rồi lại sửa tiếp',
};

function codeClass(code: string) {
  if (code === 'UU') return 'conf';
  if (code === '??') return 'untr';
  if (code === '!!') return 'ign';
  if (code[1] !== ' ') return 'mod';
  return 'stg';
}

// ---------- file tree ----------

type Node = { name: string; path: string; dir: boolean; kids: Node[] };

function buildTree(paths: string[]): Node[] {
  const root: Node = { name: '', path: '', dir: true, kids: [] };
  for (const p of paths) {
    const parts = p.split('/');
    let cur = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      const dir = i < parts.length - 1;
      let n = cur.kids.find((k) => k.name === part && k.dir === dir);
      if (!n) {
        n = { name: part, path, dir, kids: [] };
        cur.kids.push(n);
      }
      cur = n;
    });
  }
  const sort = (ns: Node[]) => {
    ns.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name)));
    ns.forEach((n) => sort(n.kids));
  };
  sort(root.kids);
  return root.kids;
}

function Files({ st, open, onOpen, onNew }: { st: State; open: string | null; onOpen: (p: string) => void; onNew: () => void }) {
  const fs = useMemo(() => fileStates(st), [st]);
  const paths = Object.keys(fs);
  const tree = useMemo(() => buildTree(paths), [paths.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const dirCode = (prefix: string) => {
    const codes = paths.filter((p) => p.startsWith(prefix + '/')).map((p) => shortCode(fs[p]));
    if (codes.includes('UU')) return 'conf';
    if (codes.some((c) => c[1] !== ' ' && c !== '!!' && c !== '??')) return 'mod';
    if (codes.some((c) => c[0] !== ' ' && c !== '!!' && c !== '??')) return 'stg';
    if (codes.length && codes.every((c) => c === '!!')) return 'ign';
    if (codes.includes('??')) return 'untr';
    return '';
  };
  const render = (nodes: Node[], depth: number): ReactNode =>
    nodes.map((n) => {
      if (n.dir) {
        const isClosed = closed[n.path];
        return (
          <div key={'d' + n.path}>
            <button className={`fx-row fx-dir ${dirCode(n.path)}`} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setClosed((c) => ({ ...c, [n.path]: !isClosed }))}>
              <span className="fx-caret">{isClosed ? '▸' : '▾'}</span>
              {n.name}
            </button>
            {!isClosed && render(n.kids, depth + 1)}
          </div>
        );
      }
      const code = shortCode(fs[n.path]);
      const deleted = st.work[n.path] === undefined;
      return (
        <button
          key={n.path}
          className={`fx-row fx-file ${code.trim() ? codeClass(code) : ''}${open === n.path ? ' on' : ''}${deleted ? ' del' : ''}`}
          style={{ paddingLeft: 22 + depth * 14 }}
          onClick={() => onOpen(n.path)}
          title={code.trim() ? `${code.replace(/ /g, '·')}  ${CODE_INFO[code] || ''}` : 'Không đổi so với commit gần nhất'}
        >
          <span className="fx-name">{n.name}</span>
          {code.trim() && <span className="fx-code">{code.replace(/ /g, '·')}</span>}
        </button>
      );
    });
  return (
    <div className="fx">
      <div className="fx-head">
        <span>oop-demo</span>
        <button className="fx-add" onClick={onNew} title="Tạo file mới">
          + File
        </button>
      </div>
      <div className="fx-body">{render(tree, 0)}</div>
      <div className="fx-legend">
        <span className="untr">??</span> untracked <span className="mod">·M</span> sửa chưa add <span className="stg">M·</span> đã add <span className="conf">UU</span> conflict{' '}
        <span className="ign">!!</span> ignored
      </div>
    </div>
  );
}

// ---------- editor ----------

function Editor({ st, path, onSave, onClose, onRun }: { st: State; path: string; onSave: (p: string, v: string | null) => void; onClose: () => void; onRun: (cmd: string) => void }) {
  const disk = st.work[path];
  const [draft, setDraft] = useState(disk ?? '');
  const [base, setBase] = useState(disk);
  // follow changes made by git commands while there are no unsaved edits
  useEffect(() => {
    if (disk !== base) {
      if (draft === (base ?? '')) setDraft(disk ?? '');
      setBase(disk);
    }
  }, [disk]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = draft !== (disk ?? '');
  const conflict = /^<<<<<<< /m.test(draft);
  const save = () => onSave(path, draft === '' || draft.endsWith('\n') ? draft : draft + '\n');
  return (
    <div className="ed">
      <div className="ed-head">
        <code>{path}</code>
        {disk === undefined && <span className="ed-tag">file mới</span>}
        {dirty && <span className="ed-tag hot">chưa lưu</span>}
        <span className="ed-sp" />
        <button className="sbtn primary" onClick={save} disabled={!dirty && disk !== undefined}>
          Lưu
        </button>
        {disk !== undefined && (
          <button className="sbtn" onClick={() => onRun(`git diff -- ${path}`)} title="Xem thay đổi chưa stage của file này">
            Diff
          </button>
        )}
        {disk !== undefined && (
          <button
            className="sbtn"
            onClick={() => {
              if (confirm(`Xoá ${path} khỏi đĩa? (giống lệnh rm, chưa đụng tới Git)`)) onSave(path, null);
            }}
          >
            Xoá
          </button>
        )}
        <button className="sbtn" onClick={onClose} aria-label="Đóng editor">
          ✕
        </button>
      </div>
      {conflict && (
        <div className="ed-conflict">
          <span>
            File đang có <b>conflict</b>: phần giữa <code>&lt;&lt;&lt;&lt;&lt;&lt;&lt; HEAD</code> và <code>=======</code> là của bạn, phần sau là của branch kia.
          </span>
          <span className="row" style={{ gap: 6 }}>
            <button className="sbtn" onClick={() => setDraft(resolveMarkers(draft, 'ours'))}>
              Giữ của mình (HEAD)
            </button>
            <button className="sbtn" onClick={() => setDraft(resolveMarkers(draft, 'theirs'))}>
              Giữ của branch kia
            </button>
            <button className="sbtn" onClick={() => setDraft(resolveMarkers(draft, 'both'))}>
              Giữ cả hai
            </button>
          </span>
        </div>
      )}
      <textarea
        className="ed-area"
        value={draft}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            save();
          }
          if (e.key === 'Tab') {
            e.preventDefault();
            const t = e.currentTarget;
            const s = t.selectionStart;
            setDraft(draft.slice(0, s) + '    ' + draft.slice(t.selectionEnd));
            requestAnimationFrame(() => t.setSelectionRange(s + 4, s + 4));
          }
        }}
      />
      <div className="ed-foot">Ctrl/⌘+S để lưu. Lưu chỉ ghi file ra đĩa (working directory); muốn commit vẫn phải `git add`.</div>
    </div>
  );
}

// ---------- terminal ----------

const SHELL_CMDS = ['git', 'ls', 'cat', 'edit', 'echo', 'touch', 'rm', 'mv', 'tree', 'clear', 'help', 'teammate'];
const QUICK = ['git status', 'git add .', 'git commit -m ""', 'git log --oneline --graph --all', 'git branch -a', 'git push', 'git pull'];

function Seg({ s }: { s: Line[number] }) {
  return <span className={s.c ? 'tc-' + s.c : undefined}>{s.t}</span>;
}

function Terminal({
  st,
  lines,
  history,
  onRun,
  inputRef,
}: {
  st: State;
  lines: TermLine[];
  history: string[];
  onRun: (cmd: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const [value, setValue] = useState('');
  const [hIdx, setHIdx] = useState(-1);
  const [hint, setHint] = useState<string[]>([]);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [lines.length, hint.length]);

  const complete = () => {
    const before = value;
    const words = before.split(/\s+/);
    const cur = words[words.length - 1];
    let pool: string[];
    if (words.length === 1) pool = SHELL_CMDS;
    else if (words[0] === 'git' && words.length === 2) pool = COMPLETE_GIT;
    else {
      const sub = words[0] === 'git' ? words[1] : words[0];
      const branches = [...Object.keys(st.branches), ...Object.keys(st.tracking).map((b) => 'origin/' + b), ...Object.keys(st.tags), 'HEAD'];
      const files = [...new Set([...Object.keys(st.work), ...Object.keys(st.index)])];
      const dirs = [...new Set(files.flatMap((f) => f.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/') + '/')))];
      pool = ['switch', 'checkout', 'merge', 'rebase', 'branch', 'log', 'reset', 'revert', 'cherry-pick', 'show', 'push', 'pull', 'tag', 'diff'].includes(sub) ? [...branches, ...(sub === 'checkout' || sub === 'diff' ? files : [])] : [...files, ...dirs];
      if (sub === 'push' || sub === 'pull') pool = ['origin', ...Object.keys(st.branches)];
    }
    const hits = [...new Set(pool.filter((p) => p.startsWith(cur)))];
    if (!hits.length) return;
    let common = hits[0];
    for (const h of hits) while (!h.startsWith(common)) common = common.slice(0, -1);
    if (common.length > cur.length) {
      words[words.length - 1] = common;
      setValue(words.join(' ') + (hits.length === 1 && !common.endsWith('/') ? ' ' : ''));
      setHint([]);
    } else setHint(hits.slice(0, 30));
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      onRun(value);
      setValue('');
      setHIdx(-1);
      setHint([]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const n = Math.min(hIdx + 1, history.length - 1);
      if (n >= 0) {
        setHIdx(n);
        setValue(history[history.length - 1 - n]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const n = hIdx - 1;
      setHIdx(Math.max(n, -1));
      setValue(n >= 0 ? history[history.length - 1 - n] : '');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      complete();
    } else if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      onRun('clear');
    } else if (e.key === 'c' && e.ctrlKey && !window.getSelection()?.toString()) {
      e.preventDefault();
      setValue('');
      setHint([]);
    }
  };

  const prompt = promptInfo(st);
  return (
    <div className="term" onClick={() => !window.getSelection()?.toString() && inputRef.current?.focus()}>
      <div className="term-body" ref={body}>
        {lines.map((l, i) =>
          l.kind === 'cmd' ? (
            <div key={i} className="term-line">
              <span className="tc-green">student@sandbox</span> <span className="tc-blue">~/oop-demo</span> <span className="tc-cyan">({l.prompt})</span> <span className="tc-dim">$</span> {l.text}
            </div>
          ) : (
            <div key={i} className="term-line">
              {l.line.length ? l.line.map((s, j) => <Seg key={j} s={s} />) : ' '}
            </div>
          )
        )}
        {hint.length > 0 && <div className="term-line tc-dim">{hint.join('   ')}</div>}
        <div className="term-input">
          <span className="term-prompt">
            <span className="tc-green">student@sandbox</span> <span className="tc-blue">~/oop-demo</span> <span className="tc-cyan">({prompt})</span> <span className="tc-dim">$</span>{' '}
          </span>
          <input
            ref={inputRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKey}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            aria-label="Nhập lệnh"
          />
        </div>
      </div>
      <div className="term-quick">
        {QUICK.map((q) => (
          <button
            key={q}
            className="chip"
            onClick={(e) => {
              e.stopPropagation();
              setValue(q);
              requestAnimationFrame(() => {
                const el = inputRef.current;
                if (!el) return;
                el.focus();
                const pos = q.endsWith('""') ? q.length - 1 : q.length;
                el.setSelectionRange(pos, pos);
              });
            }}
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- commit graph ----------

const LANE_COLORS = ['#2f81f7', '#3fb950', '#d29922', '#db61a2', '#a371f7', '#f0883e', '#39c5cf'];
const H = 30;
const W = 16;

function Graph({ st, onShow }: { st: State; onShow: (id: string) => void }) {
  const { rows, lanes } = useMemo(() => layout(st, reachable(st, allTips(st))), [st]);
  const refs = localRefs(st);
  const hid = headId(st);
  const hb = headBranch(st);
  const idx = new Map(rows.map((r, i) => [r.id, i]));
  const gw = lanes * W + 12;
  const x = (lane: number) => 10 + lane * W;
  const y = (row: number) => row * H + H / 2;
  const paths: ReactNode[] = [];
  rows.forEach((r, i) => {
    r.edges.forEach((e, k) => {
      const j = idx.get(e.to);
      const pr = j === undefined ? undefined : rows[j];
      const yEnd = j === undefined ? rows.length * H : y(j);
      const xp = pr ? x(pr.lane) : x(e.lane);
      const xs = x(r.lane);
      const xe = x(e.lane);
      let d = `M ${xs} ${y(i)}`;
      if (xe !== xs) d += ` C ${xs} ${y(i) + H * 0.5}, ${xe} ${y(i) + H * 0.2}, ${xe} ${y(i) + H * 0.75}`;
      if (xp !== xe) {
        d += ` L ${xe} ${yEnd - H * 0.75} C ${xe} ${yEnd - H * 0.2}, ${xp} ${yEnd - H * 0.5}, ${xp} ${yEnd}`;
      } else d += ` L ${xp} ${yEnd}`;
      paths.push(<path key={`${r.id}-${k}`} d={d} stroke={LANE_COLORS[e.lane % LANE_COLORS.length]} strokeWidth={2} fill="none" />);
    });
  });
  const dirty = Object.values(fileStates(st)).filter((s) => s.staged || s.unstaged || s.unmerged || s.untracked).length;
  const behindRemote = Object.entries(st.remote).filter(([b, id]) => st.tracking[b] !== id);
  return (
    <div className="graph">
      <div className="graph-head">
        <b>Lịch sử commit</b>
        <span className="muted">click một commit để `git show`</span>
      </div>
      <div className="graph-status">
        <span>
          HEAD → <b>{hb || `detached tại ${short(hid || '')}`}</b>
        </span>
        <span>{dirty ? `${dirty} file có thay đổi chưa commit` : 'working tree sạch'}</span>
        {st.stash.length > 0 && <span>{st.stash.length} stash</span>}
      </div>
      <div className="graph-scroll">
        <div className="graph-rows" style={{ height: rows.length * H }}>
          <svg className="graph-svg" width={gw} height={rows.length * H} aria-hidden="true">
            {paths}
            {rows.map((r, i) => (
              <circle
                key={r.id}
                cx={x(r.lane)}
                cy={y(i)}
                r={r.id === hid ? 6 : 4.5}
                fill={st.objects[r.id].parents.length > 1 ? 'var(--surface)' : LANE_COLORS[r.lane % LANE_COLORS.length]}
                stroke={LANE_COLORS[r.lane % LANE_COLORS.length]}
                strokeWidth={r.id === hid ? 3 : 2}
              />
            ))}
          </svg>
          {rows.map((r, i) => {
            const c = st.objects[r.id];
            const names = refs[r.id] || [];
            return (
              <button key={r.id} className={'graph-row' + (r.id === hid ? ' head' : '')} style={{ top: i * H, paddingLeft: gw }} onClick={() => onShow(r.id)} title={`${c.author}\n${c.msg}`}>
                <code className="g-hash">{short(r.id)}</code>
                {r.id === hid && <span className="pill head">{hb ? `HEAD → ${hb}` : 'HEAD'}</span>}
                {names
                  .filter((n) => !(n === hb && r.id === hid))
                  .map((n) => (
                    <span key={n} className={'pill ' + (n.startsWith('origin/') ? 'remote' : n.startsWith('tag:') ? 'tag' : 'local')}>
                      {n.replace('tag: ', '🏷 ')}
                    </span>
                  ))}
                <span className="g-msg">{c.msg.split('\n')[0]}</span>
                {c.author.startsWith('Teammate') && <span className="g-who">teammate</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="graph-remote">
        <b>Server (origin):</b>{' '}
        {Object.entries(st.remote)
          .sort()
          .map(([b, id]) => (
            <span key={b} className="pill remote">
              {b} @ {short(id)}
            </span>
          ))}
        {behindRemote.length > 0 && (
          <div className="graph-warn">
            Server có thay đổi máy bạn chưa biết ({behindRemote.map(([b]) => b).join(', ')}). Chạy <code>git fetch</code> để thấy.
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- missions ----------

function Missions({ st, events, onPaste }: { st: State; events: Set<string>; onPaste: (cmd: string) => void }) {
  const done = MISSIONS.filter((m) => m.check(st, events)).map((m) => m.id);
  const [openId, setOpenId] = useState<string | null>(null);
  const firstOpen = MISSIONS.find((m) => !done.includes(m.id))?.id;
  const current = openId ?? firstOpen ?? null;
  return (
    <div className="missions">
      <div className="graph-head">
        <b>Nhiệm vụ luyện tập</b>
        <span className="muted">
          {done.length}/{MISSIONS.length} xong
        </span>
      </div>
      <div className="bar" style={{ margin: '4px 0 10px' }}>
        <i style={{ width: `${(done.length / MISSIONS.length) * 100}%` }} />
      </div>
      {MISSIONS.map((m, i) => {
        const ok = done.includes(m.id);
        const open = current === m.id;
        return (
          <div key={m.id} className={'ms' + (ok ? ' ok' : '') + (open ? ' open' : '')}>
            <button className="ms-head" onClick={() => setOpenId(open ? '' : m.id)}>
              <span className="ms-check">{ok ? '✓' : i + 1}</span>
              <span>{m.title}</span>
            </button>
            {open && (
              <div className="ms-body">
                <p className="muted">{m.why}</p>
                <ol>
                  {m.steps.map((s, k) => (
                    <li key={k}>
                      {s.split(/(`[^`]+`)/g).map((part, j) =>
                        part.startsWith('`') ? (
                          <button key={j} className="ms-cmd" onClick={() => onPaste(part.slice(1, -1))} title="Chép vào terminal">
                            {part.slice(1, -1)}
                          </button>
                        ) : (
                          <span key={j}>{part}</span>
                        )
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------- page ----------

export function GitSandbox() {
  const [st, setSt] = useState<State | null>(null);
  const [events, setEvents] = useState<string[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [lines, setLines] = useState<TermLine[]>(WELCOME);
  const [open, setOpen] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let saved: Saved | null = null;
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      /* ignore */
    }
    if (saved?.st?.v === 1) {
      setSt(saved.st);
      setEvents(saved.events || []);
      setHistory(saved.history || []);
      setLines([...WELCOME, { kind: 'out', line: [{ t: '» Đã khôi phục sandbox từ lần trước. Bấm "Reset sandbox" để làm lại từ đầu.', c: 'tip' }] }]);
    } else setSt(seed());
  }, []);

  useEffect(() => {
    if (!st) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ st, events, history: history.slice(-200) } satisfies Saved));
    } catch {
      /* ignore */
    }
  }, [st, events, history]);

  const exec = useCallback(
    (cmd: string) => {
      if (!st) return;
      const text = cmd.trim();
      const prompt = promptInfo(st);
      if (!text) {
        setLines((l) => [...l, { kind: 'cmd', prompt, text: '' }]);
        return;
      }
      setHistory((h) => (h[h.length - 1] === text ? h : [...h, text]));
      if (text === 'history') {
        setLines((l) => [...l, { kind: 'cmd', prompt, text }, ...history.slice(-30).map((h, i) => ({ kind: 'out' as const, line: [{ t: `${String(i + 1).padStart(4)}  ${h}` }] }))]);
        return;
      }
      const r = run(st, text);
      setSt(r.state);
      if (r.events.length) setEvents((e) => [...new Set([...e, ...r.events])]);
      if (r.clear) setLines([]);
      else setLines((l): TermLine[] => [...l, { kind: 'cmd' as const, prompt, text }, ...r.out.map((line) => ({ kind: 'out' as const, line }))].slice(-800));
      if (r.open) setOpen(r.open);
    },
    [st, history]
  );

  const paste = (cmd: string) => {
    const el = inputRef.current;
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, cmd);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.focus();
  };

  const evSet = useMemo(() => new Set(events), [events]);

  if (!st) return <div className="page">Đang tải sandbox…</div>;

  const saveFile = (p: string, v: string | null) => {
    const next = structuredClone(st);
    if (v === null) {
      delete next.work[p];
      setOpen(null);
    } else next.work[p] = v;
    setSt(next);
    setLines((l) => [...l, { kind: 'out', line: [{ t: v === null ? `(editor) đã xoá ${p}` : `(editor) đã lưu ${p}`, c: 'dim' }] }]);
  };

  const newFile = () => {
    const name = prompt('Tên file mới (vd: docs/todo.md hoặc src/model/Teacher.java):')?.trim().replace(/^\.?\//, '');
    if (!name) return;
    if (name.startsWith('.git/') || name === '.git') return alert('Không tạo file trong .git/');
    if (st.work[name] === undefined) saveFile(name, '');
    setOpen(name);
  };

  const reset = () => {
    if (!confirm('Reset sandbox về trạng thái ban đầu? Mọi commit, branch và tiến độ nhiệm vụ trong sandbox sẽ mất.')) return;
    setSt(seed());
    setEvents([]);
    setLines([...WELCOME, { kind: 'out', line: [{ t: '» Sandbox đã được reset.', c: 'tip' }] }]);
    setOpen(null);
  };

  return (
    <div className="sandbox">
      <div className="sbx-head">
        <div>
          <span className="eyebrow">Bài 02-2 · thực hành</span>
          <h1>Git terminal sandbox</h1>
          <p className="muted">
            Repo Java giả lập chạy trong trình duyệt: sửa file bên trái, gõ lệnh git bên phải, xem lịch sử thay đổi ngay bên dưới. Lý thuyết xem ở{' '}
            <Link href="/lecture/02-2/">bài Version Control</Link>.
          </p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => exec('teammate push')} title="Giả lập một bạn cùng nhóm push commit lên origin/main">
            👥 Đồng đội push
          </button>
          <button className="btn" onClick={reset}>
            ↺ Reset sandbox
          </button>
        </div>
      </div>

      <div className="sbx-top">
        <Files st={st} open={open} onOpen={setOpen} onNew={newFile} />
        <div className="sbx-main">
          {open && <Editor key={open} st={st} path={open} onSave={saveFile} onClose={() => setOpen(null)} onRun={exec} />}
          <Terminal st={st} lines={lines} history={history} onRun={exec} inputRef={inputRef} />
        </div>
      </div>

      <div className="sbx-bottom">
        <Graph st={st} onShow={(id) => exec(`git show --stat ${short(id)}`)} />
        <Missions st={st} events={evSet} onPaste={paste} />
      </div>
    </div>
  );
}

