'use client';
import { Icon } from '@barakah/ui';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { fetchBlob, type Staff } from '@/lib/api';

export interface TabItem<K extends string> {
  key: K;
  label: string;
  icon?: string;
  /** A count shown beside the label; hidden when undefined. */
  count?: number;
}

/**
 * The one way a console page switches between its own sections: underline tabs, keyboard-friendly
 * (arrow keys, Home, End). Filters inside a section use the pill-shaped `.segmented` group instead.
 */
export function SectionTabs<K extends string>({
  items,
  value,
  onChange,
  label,
}: {
  items: ReadonlyArray<TabItem<K>>;
  value: K;
  onChange: (key: K) => void;
  label: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = items.length - 1;
    const next =
      e.key === 'ArrowRight'
        ? i === last
          ? 0
          : i + 1
        : e.key === 'ArrowLeft'
          ? i === 0
            ? last
            : i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    onChange(items[next]!.key);
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div className="tabs section-tabs" role="tablist" aria-label={label} ref={list}>
      {items.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            className="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            onKeyDown={(e) => move(e, i)}
          >
            {t.icon && <Icon name={t.icon} size="sm" />}
            <span>{t.label}</span>
            {t.count !== undefined && (
              <span className={`tab-count${t.count === 0 ? ' zero' : ''}`}>{t.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** A filter bar: fields sit side by side and wrap on narrow screens. */
export function Toolbar({
  children,
  onSubmit,
  label = 'Filters',
}: {
  children: ReactNode;
  onSubmit?: () => void;
  label?: string;
}) {
  if (onSubmit)
    return (
      <form
        className="toolbar filter-panel"
        aria-label={label}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        {children}
      </form>
    );
  return (
    <div className="toolbar filter-panel" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export const ROLE_LABEL: Record<string, string> = {
  super_admin: 'Super admin',
  support: 'Support',
  kyc_reviewer: 'KYC reviewer',
  finance: 'Finance',
};
export const roleLabel = (role: string) =>
  ROLE_LABEL[role] ?? role.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

/** "under_review" -> "Under review" */
export const humanize = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

// One object URL per picture version, shared by every avatar on the page (top bar, profile).
const pictures = new Map<string, Promise<string | null>>();
function picture(staffId: string, version: number): Promise<string | null> {
  const key = `${staffId}:${version}`;
  let p = pictures.get(key);
  if (!p) {
    p = fetchBlob('/admin/auth/avatar')
      .then((b) => URL.createObjectURL(b))
      .catch(() => null); // no picture to show: the initials are shown instead
    pictures.set(key, p);
  }
  return p;
}

/** The signed-in staff member's picture, or their initials when there is none. */
export function StaffAvatar({
  staff,
  size = 36,
  preview,
}: {
  staff: Pick<Staff, 'id' | 'name' | 'avatarVersion'>;
  size?: number;
  /** A just-chosen picture to show before the server has it. */
  preview?: string | null;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const version = staff.avatarVersion ?? null;
  useEffect(() => {
    let alive = true;
    if (version === null) {
      setSrc(null);
      return;
    }
    void picture(staff.id, version).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [staff.id, version]);
  const shown = preview ?? src;
  return (
    <span
      className={`avatar staff-avatar${shown ? ' has-photo' : ''}`}
      style={{ inlineSize: size, blockSize: size, fontSize: Math.max(11, size * 0.36) }}
      aria-hidden="true"
    >
      {shown ? <img src={shown} alt="" /> : initials(staff.name)}
    </span>
  );
}

export const PAGE_SIZE = 50;

/** "Showing 51–100 of 312" with Previous and Next: every staff work queue pages instead of stopping short (OPS-04). */
export function Pager({
  total,
  offset,
  limit = PAGE_SIZE,
  onChange,
  noun = 'items',
}: {
  total: number | undefined;
  offset: number;
  limit?: number;
  onChange: (offset: number) => void;
  noun?: string;
}) {
  if (!total) return null;
  const from = Math.min(total, offset + 1);
  const to = Math.min(total, offset + limit);
  return (
    <nav className="pager" aria-label={`Pages of ${noun}`}>
      <span className="muted small">
        Showing {from.toLocaleString('en-NG')}–{to.toLocaleString('en-NG')} of{' '}
        {total.toLocaleString('en-NG')} {noun}
      </span>
      {total > limit && (
        <span className="actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={offset === 0}
            onClick={() => onChange(Math.max(0, offset - limit))}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={offset + limit >= total}
            onClick={() => onChange(offset + limit)}
          >
            Next
          </button>
        </span>
      )}
    </nav>
  );
}

/**
 * A panel that slides in from the right, for reviewing one item of a queue without leaving the list (ADM-03).
 * Built on <dialog>, like Modal, so focus stays inside and Escape closes it.
 */
export function Drawer({
  open,
  onClose,
  title,
  sub,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  sub?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose(); // a click on the backdrop
      }}
    >
      <div className="drawer-inner">
        <header className="drawer-head">
          <div>
            <h2 id={id}>{title}</h2>
            {sub && <div className="muted small">{sub}</div>}
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" />
          </button>
        </header>
        <div className="drawer-body">{children}</div>
        {footer && <footer className="drawer-foot">{footer}</footer>}
      </div>
    </dialog>
  );
}

/** Ticked rows of one page of a queue. Changing page or filter should call clear(). */
export function useSelection() {
  const [ids, setIds] = useState<string[]>([]);
  const toggle = (id: string) =>
    setIds((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const setAll = (all: string[], on: boolean) => setIds(on ? all : []);
  return { ids, has: (id: string) => ids.includes(id), toggle, setAll, clear: () => setIds([]) };
}

/** Shown while rows are ticked: how many, the bulk actions, and a way to untick (ADM-04). */
export function SelectionBar({
  count,
  noun,
  onClear,
  children,
}: {
  count: number;
  noun: string;
  onClear: () => void;
  children: ReactNode;
}) {
  if (!count) return null;
  return (
    <div className="selection-bar" role="group" aria-label={`Actions for the ticked ${noun}`}>
      <strong>
        {count} {count === 1 ? noun.replace(/s$/, '') : noun} ticked
      </strong>
      <span className="actions">{children}</span>
      <button type="button" className="link-btn" onClick={onClear}>
        Untick all
      </button>
    </div>
  );
}

/** Runs one action per ticked row and says how it went, e.g. "Approved 3, 1 could not be changed". */
export async function eachOf(
  ids: string[],
  run: (id: string) => Promise<unknown>,
): Promise<{ done: number; failed: number }> {
  const r = await Promise.allSettled(ids.map(run));
  const failed = r.filter((x) => x.status === 'rejected').length;
  return { done: r.length - failed, failed };
}
