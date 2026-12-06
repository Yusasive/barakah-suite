'use client';
import { Icon, Modal } from '@barakah/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { get } from '@/lib/api';
import { visibleSections } from '@/lib/nav';

interface Row {
  key: string;
  label: string;
  group: string;
  icon: string;
  href: string;
}
interface Hit {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  href: string;
}
const TYPE_ICON: Record<string, string> = {
  Business: 'building-2',
  Person: 'user',
  Ticket: 'life-buoy',
  Funding: 'hand-coins',
};

/**
 * ⌘K / Ctrl+K: jump to a section, or find a business, person, ticket or funding reference (ADM-02). Pages and
 * records sit in one list that the arrow keys move through.
 */
export function CommandPalette({ permissions }: { permissions?: readonly string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const pages = useMemo<Row[]>(
    () => [
      ...visibleSections(undefined, permissions).map((s) => ({
        key: `page-${s.key}`,
        label: s.label,
        group: 'Page',
        icon: s.icon,
        href: `/${s.key}`,
      })),
      { key: 'page-profile', label: 'My profile', group: 'Page', icon: 'user', href: '/profile' },
    ],
    [permissions],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setHits([]);
    requestAnimationFrame(() => input.current?.focus());
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    setActive(0);
    if (!open || q.length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    setSearching(true);
    const t = setTimeout(() => {
      get<{ results: Hit[] }>(`/admin/search?q=${encodeURIComponent(q)}`)
        .then((r) => alive && setHits(r.results))
        .catch(() => alive && setHits([]))
        .finally(() => alive && setSearching(false));
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [open, query]);

  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    const matchingPages = q
      ? pages.filter((p) => p.label.toLowerCase().includes(q))
      : pages.slice(0, 10);
    return [
      ...matchingPages,
      ...hits.map((h) => ({
        key: `${h.type}-${h.id}`,
        label: h.subtitle ? `${h.title} · ${h.subtitle}` : h.title,
        group: h.type,
        icon: TYPE_ICON[h.type] ?? 'search',
        href: h.href,
      })),
    ];
  }, [pages, hits, query]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        className="cmd-trigger"
        aria-label="Search businesses, people, tickets… ⌘K"
        aria-keyshortcuts="Meta+K Control+K"
        onClick={() => setOpen(true)}
      >
        <Icon name="search" size="sm" />
        <span className="cmd-trigger-text">Search businesses, people, tickets…</span>
        <kbd className="cmd-kbd">⌘K</kbd>
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Search the console">
        <div className="cmd-palette">
          <div className="cmd-input-wrap">
            <Icon name="search" size="sm" />
            <input
              ref={input}
              type="search"
              className="cmd-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="A business, person, e-mail, ticket number or funding reference"
              aria-label="Search the console"
              aria-controls="cmd-results"
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((i) => Math.min(rows.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter' && rows[active]) {
                  e.preventDefault();
                  go(rows[active].href);
                }
              }}
            />
          </div>
          {rows.length === 0 ? (
            <p className="muted small" style={{ padding: '12px 4px' }}>
              {searching ? 'Searching…' : 'Nothing matches. Try a name, an e-mail or a reference.'}
            </p>
          ) : (
            <ul className="cmd-list" id="cmd-results" role="listbox" aria-label="Results">
              {rows.map((r, i) => (
                <li key={r.key} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    className={`cmd-row${i === active ? ' active' : ''}`}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go(r.href)}
                  >
                    <Icon name={r.icon} size="sm" />
                    <span className="cmd-row-label">{r.label}</span>
                    <span className="cmd-row-group">{r.group}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </>
  );
}
