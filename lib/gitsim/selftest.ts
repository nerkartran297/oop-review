// Scenario tests for the git sandbox engine. Run: npm run test:gitsim
import { run, type Result } from './commands';
import { merge3 } from './diff';
import { headBranch, headId, type State } from './repo';
import { seed } from './seed';

let st: State = seed();
let fails = 0;
let last: Result;
const text = (r: Result) => r.out.map((l) => l.map((s) => s.t).join('')).join('\n');

function sh(line: string, expectOk = true): string {
  last = run(st, line);
  st = last.state;
  const t = text(last);
  if (last.ok !== expectOk) {
    fails++;
    console.log(`✗ "${line}" ok=${last.ok}, expected ${expectOk}\n${t}\n`);
  }
  return t;
}
function expect(cond: boolean, what: string, out = '') {
  if (!cond) {
    fails++;
    console.log(`✗ ${what}\n${out}\n`);
  } else console.log(`✓ ${what}`);
}

// 1. initial status
let o = sh('git status');
expect(o.includes('On branch main') && o.includes("up to date with 'origin/main'") && o.includes('docs/') && !o.includes('.env') && !o.includes('build'), 'status: untracked docs/, ignored .env/build hidden', o);

// 2. ignored file
o = sh('git add .env', false);
expect(o.includes('ignored by one of your .gitignore'), 'add .env is refused', o);

// 3. add + commit
sh('git add docs/notes.md');
o = sh('git status -s');
expect(o.includes('A  docs/notes.md'), 'short status shows A', o);
o = sh('git commit -m "Add team notes"');
expect(/\[main [0-9a-f]{7}\] Add team notes/.test(o) && o.includes('create mode 100644 docs/notes.md'), 'commit output', o);
o = sh('git status');
expect(o.includes('ahead of') && o.includes('nothing to commit, working tree clean'), 'clean & ahead after commit', o);

// 4. commit without add
sh('echo "// TODO: menu" >> src/Main.java');
o = sh('git commit -m "x"', false);
expect(o.includes('no changes added to commit'), 'commit refuses when nothing staged', o);
o = sh('git diff');
expect(o.includes('+// TODO: menu') && o.includes('diff --git a/src/Main.java'), 'git diff shows change', o);

// 5. switch blocked by local change that conflicts
o = sh('git switch feature/grades', false);
expect(o.includes('would be overwritten by checkout'), 'switch blocked by dirty Main.java', o);
sh('git commit -am "Add TODO"');

// 6. merge conflict
o = sh('git merge feature/grades');
expect(o.includes('CONFLICT (content): Merge conflict in src/Main.java') && st.seq?.kind === 'merge', 'merge stops with conflict', o);
o = sh('git status');
expect(o.includes('both modified:   src/Main.java') && o.includes('You have unmerged paths'), 'status during conflict', o);
expect(st.work['src/Main.java'].includes('<<<<<<< HEAD') && st.work['src/Main.java'].includes('>>>>>>> feature/grades'), 'conflict markers in file', st.work['src/Main.java']);
expect(st.work['src/service/GradeService.java'] !== undefined && st.index['src/service/GradeService.java'] !== undefined, 'non-conflicting file merged in');
sh('git commit -m "m"', false);
// resolve: keep both lines
st.work['src/Main.java'] = st.work['src/Main.java']
  .split('\n')
  .filter((l) => !/^(<<<<<<<|=======|>>>>>>>)/.test(l) && !l.includes('"Hello OOP - Grades"'))
  .join('\n');
sh('git add src/Main.java');
o = sh('git commit');
const mc = st.objects[headId(st)!];
expect(mc.parents.length === 2 && mc.msg === "Merge branch 'feature/grades'", 'merge commit with 2 parents and default message', o);

// 7. teammate + rejected push + divergent pull
sh('teammate push');
o = sh('git push', false);
expect(o.includes('[rejected]') && o.includes('fetch first'), 'push rejected (fetch first)', o);
o = sh('git pull', false);
expect(o.includes('Need to specify how to reconcile divergent branches'), 'pull on diverged asks how to reconcile', o);
o = sh('git pull --no-rebase');
expect(o.includes("Merge made by the 'ort' strategy."), 'pull --no-rebase merges', o);
o = sh('git push');
expect(o.includes('main -> main') && st.remote.main === headId(st), 'push succeeds after pull', o);

// 8. remote-only branch
o = sh('git switch fix/typo');
expect(o.includes("set up to track 'origin/fix/typo'") && headBranch(st) === 'fix/typo', 'switch creates tracking branch', o);
sh('git switch main');

// 9. stash
sh('echo "app.debug=true" >> config.properties');
o = sh('git stash');
expect(o.includes('Saved working directory') && !st.work['config.properties'].includes('debug'), 'stash saves and cleans', o);
sh('git switch feature/grades');
sh('git switch main');
o = sh('git stash pop');
expect(st.work['config.properties'].includes('debug') && st.stash.length === 0, 'stash pop restores', o);
sh('git restore config.properties');
expect(!st.work['config.properties'].includes('debug'), 'restore discards change');

// 10. reset --hard and reflog rescue
const before = headId(st)!;
o = sh('git reset --hard HEAD~1');
expect(headId(st) !== before, 'reset --hard moved HEAD', o);
o = sh('git reflog');
expect(o.includes('reset: moving to HEAD~1'), 'reflog shows reset', o);
sh('git reset --hard HEAD@{1}');
expect(headId(st) === before, 'reset back via HEAD@{1}');

// 11. branch, commit, rebase
sh('git switch -c feature/menu v1.0');
sh('echo "# Menu" > docs/menu.md');
sh('git add . && git commit -m "Add menu doc"');
o = sh('git rebase main');
expect(o.includes('Successfully rebased') && st.objects[headId(st)!].parents[0] === st.branches.main, 'rebase onto main', o);
sh('git switch main');
o = sh('git merge feature/menu');
expect(o.includes('Fast-forward'), 'fast-forward merge after rebase', o);
o = sh('git branch -d feature/menu');
expect(o.includes('Deleted branch feature/menu'), 'delete merged branch', o);

// 12. revert
o = sh('git revert HEAD');
expect(o.includes('Revert "Add menu doc"') && st.work['docs/menu.md'] === undefined, 'revert removes file in new commit', o);

// 13. detached HEAD warning
sh('git checkout v1.0');
sh('echo x > tmp.txt && git add tmp.txt && git commit -m "experiment"');
o = sh('git switch main');
expect(o.includes('leaving 1 commit behind'), 'leaving detached commit warns', o);

// 14. new branch push needs -u
sh('git switch -c feature/x');
o = sh('git push', false);
expect(o.includes('has no upstream branch'), 'push without upstream', o);
o = sh('git push -u origin feature/x');
expect(o.includes('[new branch]') && st.upstream['feature/x'] === 'feature/x', 'push -u sets upstream', o);

// 15. force-with-lease protects teammate work
sh('git switch main');
sh('teammate push');
sh('git fetch');
sh('teammate push');
sh('git commit --allow-empty -m "local"');
o = sh('git push --force-with-lease', false);
expect(o.includes('stale info'), 'force-with-lease rejects unseen remote commits', o);

// 16. diff3 unit
const m = merge3('a\nb\nc\nd\ne\n', 'A\nb\nc\nd\ne\n', 'a\nb\nc\nd\nE\n', 'HEAD', 'x');
expect(!m.conflict && m.text === 'A\nb\nc\nd\nE\n', 'merge3: separate edits merge cleanly', m.text);
const m2 = merge3('a\nb\n', 'a\nB1\n', 'a\nB2\n', 'HEAD', 'x');
expect(m2.conflict && m2.text.includes('<<<<<<< HEAD\nB1\n=======\nB2\n>>>>>>> x'), 'merge3: same line conflicts', m2.text);

// 17. log graph prints
o = sh('git log --oneline --graph --all -n 12');
console.log(o);

// 18. chaining and unknown command
o = sh('git sttaus', false);
expect(o.includes('The most similar command is') && o.includes('status'), 'typo suggestion', o);
o = sh('false-cmd && git status', false);
expect(!o.includes('On branch'), '&& stops after failure', o);

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
if (fails) process.exit(1);
