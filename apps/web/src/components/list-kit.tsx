'use client';
import { Button, Icon, TextField } from '@barakah/ui';
import { useRouter } from 'next/navigation';
import { useId } from 'react';

const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase();

/** A person or business in a table: a small initial badge beside the name, so rows are easier to scan. */
export function PartyCell({ name, id }: { name: string; id?: string }) {
  return (
    <span className="party">
      <span className="party-badge" aria-hidden="true">
        {initial(name)}
      </span>
      <span className="party-name" id={id}>
        {name}
      </span>
    </span>
  );
}

/** "Showing 1 to 20" with Previous and Next, the same on every list. */
export function Pager({
  offset,
  shown,
  size,
  more,
  onChange,
}: {
  offset: number;
  shown: number;
  size: number;
  more: boolean;
  onChange: (offset: number) => void;
}) {
  return (
    <div className="pager">
      <span>
        Showing {offset + 1} to {offset + shown}
      </span>
      <span className="pager-btns">
        <Button
          allowReadOnly
          small
          variant="secondary"
          disabled={offset === 0}
          onClick={() => onChange(Math.max(0, offset - size))}
        >
          Previous
        </Button>
        <Button
          allowReadOnly
          small
          variant="secondary"
          disabled={!more}
          onClick={() => onChange(offset + size)}
        >
          Next
        </Button>
      </span>
    </div>
  );
}

/** The stages a document passes through, with the ones behind it ticked and the current one marked. */
export function StepTrail({ steps, at, label }: { steps: string[]; at: number; label: string }) {
  return (
    <ol className="flow-steps trail" aria-label={label}>
      {steps.map((s, i) => (
        <li key={s} className={i < at ? 'done' : i === at ? 'now' : undefined}>
          <span className="flow-dot" aria-hidden="true">
            {i < at ? <Icon name="check" size="sm" /> : i + 1}
          </span>
          {s}
        </li>
      ))}
    </ol>
  );
}

/** On a phone, a row of many links is replaced by one picker showing where you are, so every choice is reachable and none is cut off. */
export function SectionSelect({
  label,
  groups,
  current,
}: {
  label: string;
  groups: Array<{ label?: string; items: Array<{ href: string; label: string }> }>;
  current: string;
}) {
  const router = useRouter();
  const id = useId();
  return (
    <div className="section-select">
      <label className="visually-hidden" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="select"
        value={current}
        onChange={(e) => router.push(e.target.value)}
      >
        {groups.map((g, i) =>
          g.label ? (
            <optgroup key={g.label} label={g.label}>
              {g.items.map((t) => (
                <option key={t.href} value={t.href}>
                  {t.label}
                </option>
              ))}
            </optgroup>
          ) : (
            g.items.map((t) => (
              <option key={`${i}-${t.href}`} value={t.href}>
                {t.label}
              </option>
            ))
          ),
        )}
      </select>
    </div>
  );
}

/** The search box at the head of a list's filter bar. */
export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <TextField
      grow
      label="Search"
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoComplete="off"
    />
  );
}
