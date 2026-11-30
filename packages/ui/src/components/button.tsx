'use client';
import { type ButtonHTMLAttributes, createContext, type ReactNode, useContext } from 'react';
import { type ButtonVariant as Variant, buttonClass, READ_ONLY_REASON } from './button-class';

const ReadOnly = createContext(false);

/**
 * Marks everything inside as view-only (a lapsed trial or subscription) or, with `value={false}`, as exempt from it (billing,
 * the person's own profile). Every Button inside a view-only area is faded and cannot be pressed, unless it only reads.
 */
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
  /**
   * This button only reads (export, download, print, page, show or hide, cancel), so it stays usable when the company is
   * view-only. Everything else is locked then: the server would refuse the change anyway.
   */
  allowReadOnly?: boolean;
}) {
  const locked = useContext(ReadOnly) && !allowReadOnly;
  return (
    <button
      {...rest}
      className={`${buttonClass(variant, small)}${locked ? ' btn-locked' : ''}`}
      disabled={disabled || loading || locked}
      aria-busy={loading || undefined}
      title={locked ? READ_ONLY_REASON : title}
    >
      {loading && <span className="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}
