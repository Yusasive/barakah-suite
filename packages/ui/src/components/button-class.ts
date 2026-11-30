// Server-safe: no 'use client', so Server Components can call these directly.
export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'ghost' | 'danger' | 'light';

export const buttonClass = (variant: ButtonVariant = 'primary', small = false) =>
  `btn btn-${variant}${small ? ' btn-sm' : ''}`;

/** Why a locked button is locked: shown as its tooltip and read out by screen readers. */
export const READ_ONLY_REASON =
  'View-only: your trial or subscription has ended. Choose a plan to make changes.';
