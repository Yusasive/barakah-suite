import { Icon } from '@barakah/ui';
('use client');

const RULES: Array<[string, (v: string) => boolean]> = [
  ['At least 10 characters', (v) => v.length >= 10],
  ['A letter', (v) => /[A-Za-z]/.test(v)],
  ['A number', (v) => /\d/.test(v)],
];

/** Shows, as the person types, which of the rules the new password already meets. */
export function PasswordRules({ value }: { value: string }) {
  return (
    <ul className="pw-rules" aria-label="What a good one needs">
      {RULES.map(([label, ok]) => {
        const met = ok(value);
        return (
          <li key={label} className={met ? 'met' : undefined}>
            <span aria-hidden="true">
              <Icon name={met ? 'check' : 'circle'} size="sm" />
            </span>
            {label}
            <span className="visually-hidden">{met ? ' (done)' : ' (not yet)'}</span>
          </li>
        );
      })}
    </ul>
  );
}
