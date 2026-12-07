// Practice missions for the sandbox. Each is checked against the state and the events seen so far.
import { ancestors, type State } from './repo';
import { seed } from './seed';

export type Mission = {
  id: string;
  title: string;
  why: string;
  steps: string[]; // text with `commands` that can be clicked
  check: (st: State, ev: Set<string>) => boolean;
};

const SEED = seed();
const SEED_GRADES = SEED.branches['feature/grades'];
const reachesAny = (st: State, id: string) => Object.values(st.branches).some((t) => ancestors(st, t).has(id));

export const MISSIONS: Mission[] = [
  {
    id: 'look',
    title: 'Làm quen với repo',
    why: 'Luôn xem trạng thái trước khi làm gì đó.',
    steps: ['Xem trạng thái: `git status`', 'Xem lịch sử: `git log --oneline --graph --all`', 'Xem branch: `git branch -a`'],
    check: (_, ev) => ev.has('status') && (ev.has('log') || ev.has('log:graph')),
  },
  {
    id: 'first-commit',
    title: 'Commit file mới',
    why: '`docs/notes.md` đang untracked: Git chưa theo dõi nó.',
    steps: ['`git add docs/notes.md`', 'Kiểm tra lại: `git status`', '`git commit -m "Add team notes"`'],
    check: (st) => Object.values(st.branches).some((t) => st.objects[t] && 'docs/notes.md' in st.objects[t].tree),
  },
  {
    id: 'ignore',
    title: '.gitignore bảo vệ file bí mật',
    why: '`.env` chứa mật khẩu, `build/` là file sinh ra khi build: không bao giờ commit.',
    steps: ['Thử `git add .env` và đọc thông báo', 'Xem file bị ignore: `git status --ignored`', 'Đọc quy tắc: `cat .gitignore`'],
    check: (_, ev) => ev.has('add:ignored'),
  },
  {
    id: 'diff',
    title: 'Sửa, xem diff, rồi commit',
    why: 'Đọc lại diff trước khi commit giúp tránh commit nhầm.',
    steps: ['Click `src/Main.java` bên trái, sửa một dòng, bấm Lưu', '`git diff` (thay đổi chưa stage)', '`git add src/Main.java` rồi `git diff --staged`', '`git commit -m "Update Main"`'],
    check: (_, ev) => ev.has('diff') && ev.has('diff:staged') && ev.has('commit'),
  },
  {
    id: 'branch',
    title: 'Làm việc trên branch riêng',
    why: 'Không code thẳng trên main: mỗi tính năng một branch.',
    steps: ['`git switch -c feature/hello`', 'Tạo file: `echo "hi" > docs/hello.md`, add và commit', '`git switch main`', '`git merge feature/hello`', 'Dọn dẹp: `git branch -d feature/hello`'],
    check: (_, ev) => ev.has('switch:create') && (ev.has('merge:ff') || ev.has('merge:commit')),
  },
  {
    id: 'conflict',
    title: 'Giải quyết merge conflict',
    why: '`main` và `feature/grades` cùng sửa một dòng trong `src/Main.java`.',
    steps: [
      '`git switch main` rồi `git merge feature/grades`',
      'Mở `src/Main.java`, giữ nội dung đúng, xoá các dòng `<<<<<<<`, `=======`, `>>>>>>>`',
      '`git add src/Main.java`',
      '`git commit` (message có sẵn)',
    ],
    check: (st, ev) => ev.has('commit:merge') && ancestors(st, st.branches.main).has(SEED_GRADES),
  },
  {
    id: 'rejected',
    title: 'Push bị từ chối và cách làm đúng',
    why: 'Đồng đội push trước bạn. Không được `--force`!',
    steps: ['Commit gì đó trên main', 'Bấm nút "Đồng đội push" (hoặc `teammate push`)', '`git push` → bị reject', '`git pull --no-rebase`, giải quyết conflict nếu có', '`git push` lại'],
    check: (st, ev) => ev.has('push:rejected') && ev.has('pull') && st.teammate > 0 && st.remote.main === st.branches.main && ancestors(st, st.remote.main).size > 0 && [...ancestors(st, st.remote.main)].some((id) => st.objects[id].msg.includes('from teammate')),
  },
  {
    id: 'stash',
    title: 'Cất tạm việc đang làm bằng stash',
    why: 'Đang sửa dở mà cần chuyển branch gấp.',
    steps: ['Sửa `config.properties` (đừng commit)', '`git stash`', '`git switch feature/grades`, xem gì đó, rồi `git switch main`', '`git stash pop`'],
    check: (_, ev) => ev.has('stash:push') && (ev.has('stash:pop') || ev.has('stash:apply')),
  },
  {
    id: 'revert',
    title: 'Undo commit đã push bằng revert',
    why: 'Commit đã push thì không reset, mà revert (tạo commit đảo ngược).',
    steps: ['`git log --oneline` chọn một commit', '`git revert <hash>`', '`git push`'],
    check: (_, ev) => ev.has('revert'),
  },
  {
    id: 'reflog',
    title: 'Cứu commit bằng reflog',
    why: '`reset --hard` lỡ tay vẫn cứu được, miễn là đã từng commit.',
    steps: ['`git reset --hard HEAD~1` (commit cuối "biến mất")', '`git reflog` tìm hash của nó', '`git reset --hard <hash>` để lấy lại'],
    check: (st, ev) => ev.has('reflog') && [...ev].some((e) => e.startsWith('reset:lost:') && reachesAny(st, e.slice(11))),
  },
  {
    id: 'detached',
    title: 'Ghé thăm quá khứ (detached HEAD)',
    why: 'Xem code ở phiên bản cũ mà không làm hỏng branch.',
    steps: ['`git checkout v1.0`', '`ls src` và `git status`', 'Quay lại: `git switch -`'],
    check: (st, ev) => ev.has('detached') && 'branch' in st.head,
  },
  {
    id: 'rebase',
    title: 'Rebase cho lịch sử thẳng',
    why: 'Xếp commit của branch lên đầu main thay vì tạo merge commit.',
    steps: ['`git switch feature/grades`', '`git rebase main` (có conflict: sửa, `git add`, `git rebase --continue`)', '`git log --oneline --graph --all` so sánh'],
    check: (_, ev) => ev.has('rebase'),
  },
];
