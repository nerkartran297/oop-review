// Validate lecture data: node scripts/validate.mjs [id ...]
// Checks JSON shape, quiz answers, mermaid syntax, KaTeX syntax, code fences and stray dollar signs.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DP = (await import('dompurify')).default;
DP.sanitize = (s) => s;
DP.addHook = DP.removeHook = DP.removeHooks = () => {};
const mermaid = (await import('mermaid')).default;
const katex = (await import('katex')).default;

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const want = process.argv.slice(2);
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .filter((f) => !want.length || want.includes(f.replace('.json', '')));

const SECTION_KEYS = new Set(['heading', 'points', 'table', 'tables', 'code', 'mermaid', 'diagrams', 'examples', 'pitfalls', 'note']);
let errors = 0;
const MAXLEN = 200;
const err = (f, where, msg) => {
  errors++;
  console.log(`✗ ${f} ${where}: ${msg}`);
};

/** Check rich text: fences balanced, $math$ parses, no stray $ outside `code` or fences. */
function checkText(f, where, t) {
  if (typeof t !== 'string') return err(f, where, 'không phải string');
  const fences = (t.match(/```/g) || []).length;
  if (fences % 2) return err(f, where, 'số ``` lẻ (fence chưa đóng)');
  const noFence = t.replace(/```[a-z]*\n?[\s\S]*?```/g, '');
  const noCode = noFence.replace(/`[^`\n]+`/g, '');
  const dollars = (noCode.match(/\$/g) || []).length;
  if (dollars % 2) return err(f, where, 'số $ lẻ: dấu $ thường phải nằm trong `backtick`');
  // long paragraphs: every line (bullet or not) must stay short; split ideas into "- " bullets
  for (const line of noFence.split('\n')) {
    const body = line.replace(/^\s*- /, '');
    if (body.length > MAXLEN) err(f, where, `dòng dài ${body.length} ký tự (> ${MAXLEN}): tách thành gạch đầu dòng, ý nhỏ thụt 2 space`);
  }
  for (const m of noCode.matchAll(/\$([^$\n]+)\$/g)) {
    try {
      katex.renderToString(m[1], { throwOnError: true, strict: 'ignore' });
    } catch (e) {
      err(f, where, `KaTeX lỗi "${m[1]}": ${e.message.split('\n')[0]}`);
    }
  }
}

async function checkMermaid(f, where, src) {
  if (typeof src !== 'string' || !src.trim()) return err(f, where, 'mermaid rỗng');
  try {
    await mermaid.parse(src);
  } catch (e) {
    err(f, where, `mermaid lỗi: ${String(e.message).split('\n').slice(0, 3).join(' | ')}`);
  }
}

function checkTable(f, where, t) {
  if (!Array.isArray(t?.head) || !Array.isArray(t?.rows)) return err(f, where, 'table cần head[] và rows[][]');
  t.head.forEach((h, i) => checkText(f, `${where}.head[${i}]`, h));
  t.rows.forEach((r, i) => {
    if (!Array.isArray(r) || r.length !== t.head.length) err(f, `${where}.rows[${i}]`, `cần ${t.head.length} cột`);
    else r.forEach((c, j) => checkText(f, `${where}.rows[${i}][${j}]`, c));
  });
}

let totals = { q: 0, d: 0 };
for (const file of files) {
  const f = file.replace('.json', '');
  let d;
  try {
    d = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
  } catch (e) {
    err(f, 'file', `JSON lỗi: ${e.message}`);
    continue;
  }
  if (d.id !== f) err(f, 'id', `id "${d.id}" khác tên file`);
  checkText(f, 'summary', d.summary || '');
  let nd = 0;
  for (const [i, s] of (d.sections || []).entries()) {
    const w = `sections[${i}]`;
    for (const k of Object.keys(s)) if (!SECTION_KEYS.has(k)) err(f, w, `key lạ "${k}"`);
    checkText(f, `${w}.heading`, s.heading);
    (s.points || []).forEach((p, j) => checkText(f, `${w}.points[${j}]`, p));
    (s.pitfalls || []).forEach((p, j) => checkText(f, `${w}.pitfalls[${j}]`, p));
    if (s.note) checkText(f, `${w}.note`, s.note);
    if (s.table) checkTable(f, `${w}.table`, s.table);
    (s.tables || []).forEach((t, j) => checkTable(f, `${w}.tables[${j}]`, t));
    if (s.mermaid) {
      nd++;
      await checkMermaid(f, `${w}.mermaid`, s.mermaid);
    }
    for (const [j, g] of (s.diagrams || []).entries()) {
      nd++;
      await checkMermaid(f, `${w}.diagrams[${j}]`, g.src);
      if (g.caption) checkText(f, `${w}.diagrams[${j}].caption`, g.caption);
    }
    (s.examples || []).forEach((ex, j) => {
      if (typeof ex.code !== 'string' || !ex.code.trim()) err(f, `${w}.examples[${j}]`, 'thiếu code');
      if (ex.explain) checkText(f, `${w}.examples[${j}].explain`, ex.explain);
    });
  }
  (d.terms || []).forEach((t, i) => {
    if (!t.term || !t.def) err(f, `terms[${i}]`, 'thiếu term/def');
    checkText(f, `terms[${i}].def`, t.def || '');
  });
  (d.examTips || []).forEach((t, i) => checkText(f, `examTips[${i}]`, t));
  const seen = new Set();
  (d.quiz || []).forEach((q, i) => {
    const w = `quiz[${i}]`;
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) err(f, w, 'options phải 2-6 lựa chọn');
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= (q.options || []).length) err(f, w, 'answer ngoài phạm vi');
    if (new Set(q.options).size !== (q.options || []).length) err(f, w, 'có options trùng nhau');
    if (!q.explain) err(f, w, 'thiếu explain');
    const key = q.q.trim().toLowerCase();
    if (seen.has(key)) err(f, w, 'câu hỏi trùng');
    seen.add(key);
    checkText(f, `${w}.q`, q.q);
    (q.options || []).forEach((o, j) => checkText(f, `${w}.options[${j}]`, o));
    checkText(f, `${w}.explain`, q.explain || '');
    // code pasted as plain text in a question: lines ending in ; or { without a fence
    const bare = q.q.replace(/```[a-z]*\n?[\s\S]*?```/g, '');
    if (/\n.*[;{}]\s*(\n|$)/.test(bare)) err(f, `${w}.q`, 'có vẻ có code nhiều dòng chưa bọc trong ```java fence');
  });
  const dist = [0, 0, 0, 0, 0, 0];
  (d.quiz || []).forEach((q) => dist[q.answer]++);
  totals.q += (d.quiz || []).length;
  totals.d += nd;
  console.log(
    `${f.padEnd(5)} sections ${String((d.sections || []).length).padStart(2)} · diagrams ${String(nd).padStart(2)} · terms ${String((d.terms || []).length).padStart(2)} · quiz ${String((d.quiz || []).length).padStart(3)} · đáp án A-D ${dist.slice(0, 4).join('/')}`
  );
}
console.log(`\nTổng: ${totals.q} câu hỏi, ${totals.d} diagram. ${errors ? `${errors} lỗi.` : 'Không lỗi.'}`);
process.exit(errors ? 1 : 0);
