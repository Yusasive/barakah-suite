'use client';
import {
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
  useState,
} from 'react';
import { formatNaira, parseNairaToKobo } from '../money';

interface Common {
  label: string;
  hint?: string;
  /** Replaces the hint (design notes: "error replaces the hint"). */
  error?: string;
  grow?: boolean;
}

function Wrap({
  id,
  label,
  hint,
  error,
  grow,
  children,
}: Common & { id: string; children: ReactNode }) {
  return (
    <div className={`field${grow ? ' grow' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <small
          id={`${id}-d`}
          className="field-error"
          role="alert"
          style={{ color: 'var(--danger-text)' }}
        >
          {error}
        </small>
      ) : hint ? (
        <small id={`${id}-d`} className="muted">
          {hint}
        </small>
      ) : null}
    </div>
  );
}
const described = (id: string, c: Common) => ({
  'aria-invalid': c.error ? true : undefined,
  'aria-describedby': c.error || c.hint ? `${id}-d` : undefined,
});

export function TextField({
  label,
  hint,
  error,
  grow,
  ...rest
}: Common & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const secret = rest.type === 'password';
  return (
    <Wrap id={id} label={label} hint={hint} error={error} grow={grow}>
      {secret ? (
        <div className="input-reveal">
          <input
            {...rest}
            id={id}
            className="input"
            type={shown ? 'text' : 'password'}
            {...described(id, { label, hint, error })}
          />
          <button
            type="button"
            className="reveal"
            aria-pressed={shown}
            aria-controls={id}
            onClick={() => setShown((v) => !v)}
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
      ) : (
        <input {...rest} id={id} className="input" {...described(id, { label, hint, error })} />
      )}
    </Wrap>
  );
}

export function SelectField({
  label,
  hint,
  error,
  grow,
  children,
  ...rest
}: Common & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} grow={grow}>
      <select {...rest} id={id} className="select" {...described(id, { label, hint, error })}>
        {children}
      </select>
    </Wrap>
  );
}

export function TextAreaField({
  label,
  hint,
  error,
  grow,
  ...rest
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} grow={grow}>
      <textarea {...rest} id={id} className="textarea" {...described(id, { label, hint, error })} />
    </Wrap>
  );
}

/**
 * Currency input for Nigerian Naira: shows a ₦ prefix, opens the decimal keypad on phones,
 * and displays a live formatted preview (e.g. ₦5,000,000.00) so people never miscount zeros.
 */
export function MoneyField({
  label,
  hint,
  error,
  grow,
  value,
  ...rest
}: Common & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const id = useId();
  const raw = typeof value === 'string' ? value.trim() : '';
  const kobo = raw ? parseNairaToKobo(raw) : null;
  const preview = kobo !== null && kobo >= 0n ? formatNaira(kobo) : null;
  const effectiveHint = preview ? (hint ? `${preview} · ${hint}` : preview) : hint;
  return (
    <Wrap id={id} label={label} hint={effectiveHint} error={error} grow={grow}>
      <div className="money-input-wrap">
        <span className="money-prefix" aria-hidden="true">
          ₦
        </span>
        <input
          {...rest}
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          className="input money"
          {...described(id, { label, hint: effectiveHint, error })}
        />
      </div>
    </Wrap>
  );
}
