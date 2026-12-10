'use client';
import { useUiText } from './ui-text';
import { type ButtonHTMLAttributes, createContext, type ReactNode, useContext } from 'react';
import { type ButtonVariant as Variant, buttonClass } from './button-class';

const ReadOnly = createContext(false);

export function ReadOnlyProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <ReadOnly.Provider value={value}>{children}</ReadOnly.Provider>;
}
export const useReadOnly = () => useContext(ReadOnly);

export function Button({
  variant = 'primary',
  small,
  loading,
  children,
  disabled,
  allowReadOnly,
  title,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  small?: boolean;
  loading?: boolean;

  allowReadOnly?: boolean;
}) {
  const locked = useContext(ReadOnly) && !allowReadOnly;
  const text = useUiText();
  return (
    <button
      {...rest}
      className={`${buttonClass(variant, small)}${locked ? ' btn-locked' : ''}`}
      disabled={disabled || loading || locked}
      aria-busy={loading || undefined}
      title={locked ? text.readOnly : title}
    >
      {loading && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}
