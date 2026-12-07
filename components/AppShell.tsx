'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BY_ID, GROUPS, pct } from '../lib/data';
import { StoreProvider, useStore } from './StoreProvider';

function NavLink({ href, num, name, active, state }: { href: string; num: string; name: string; active: boolean; state?: string }) {
  return (
    <Link className="nav-link" href={href} aria-current={active ? 'page' : undefined}>
      <span className="nav-num">{num}</span>
      <span className="nav-name">{name}</span>
      {state ? <span className="nav-state">{state}</span> : null}
    </Link>
  );
}

function Sidebar({ open }: { open: boolean }) {
  const path = usePathname() || '/';
  const { store } = useStore();
  const wrongN = Object.keys(store.wrong).length;
  const is = (p: string) => path === p || path === p + '/';
  return (
    <nav className="side" id="side" aria-label="Danh sách bài giảng" data-open={open}>
      <div className="side-tools">
        <NavLink href="/" num="⌂" name="Tổng quan" active={path === '/'} />
        <NavLink href="/quiz/" num="?" name="Quiz tổng hợp" active={is('/quiz')} />
        <NavLink href="/flashcards/" num="▭" name="Flashcards tất cả" active={is('/flashcards')} />
        <NavLink href="/wrong/" num="↺" name={'Ôn câu làm sai' + (wrongN ? ` (${wrongN})` : '')} active={is('/wrong')} />
        <NavLink href="/git-sandbox/" num="$_" name="Git terminal sandbox" active={is('/git-sandbox')} />
      </div>
      {GROUPS.map((g) => (
        <div key={g.name}>
          <h4>{g.name}</h4>
          {g.ids.map((id) => {
            const d = BY_ID[id];
            if (!d) return null;
            const b = store.best[id];
            const state = store.done[id] ? '✓' : b ? pct(b.score, b.total) + '%' : '';
            return <NavLink key={id} href={`/lecture/${id}/`} num={id} name={d.title} active={is(`/lecture/${id}`)} state={state} />;
          })}
        </div>
      ))}
    </nav>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [navOpen, setNavOpen] = useState(false);
  const [q, setQ] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setNavOpen(false);
    window.scrollTo(0, 0);
  }, [path]);

  useEffect(() => {
    document.body.classList.toggle('nav-open', navOpen);
  }, [navOpen]);

  function onSearch(v: string) {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const t = v.trim();
      if (t) router.push(`/search/?q=${encodeURIComponent(t)}`);
      else if ((path || '').startsWith('/search')) router.push('/');
    }, 200);
  }

  return (
    <>
      <header className="topbar">
        <button className="menu-btn" aria-label="Mở danh sách bài" onClick={() => setNavOpen((o) => !o)}>
          ☰
        </button>
        <Link className="brand" href="/">
          <b>Ôn tập OOP</b>
          <span>IT3101E · Java</span>
        </Link>
        <div className="search">
          <input type="search" value={q} onChange={(e) => onSearch(e.target.value)} placeholder="Tìm thuật ngữ, khái niệm… (vd: polymorphism)" aria-label="Tìm kiếm" />
        </div>
      </header>
      <div className="shell">
        <Sidebar open={navOpen} />
        <main>{children}</main>
      </div>
      <div className="backdrop" onClick={() => setNavOpen(false)} />
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <StoreProvider>
      <Shell>{children}</Shell>
    </StoreProvider>
  );
}
