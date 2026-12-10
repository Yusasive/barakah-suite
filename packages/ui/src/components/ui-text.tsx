'use client';
import { createContext, type ReactNode, useContext } from 'react';

/**
 * The words the shared components use. English here; an app that speaks another language passes its own through
 * UiTextProvider (the business app does, from its messages), and one that does not (the admin console) needs nothing.
 */
export const UI_TEXT_EN = {
  status: {
    draft: 'Draft',
    submitted: 'Submitted',
    open: 'Open',
    partially_paid: 'Partially paid',
    paid: 'Paid',
    overdue: 'Overdue',
    cancelled: 'Cancelled',
    issued: 'Issued',
    posted: 'Posted',
    pending_approval: 'Pending approval',
    approved: 'Approved',
    rejected: 'Rejected',
    under_review: 'Under review',
    changes_requested: 'Changes requested',
    trialing: 'Trial',
    active: 'Active',
    past_due: 'Past due',
    expired: 'Expired',
    packed: 'Packed',
    dispatched: 'Dispatched',
    partially_delivered: 'Partly delivered',
    delivered: 'Delivered',
  },
  show: 'Show',
  hide: 'Hide',
  close: 'Close',
  dismiss: 'Dismiss notification',
  actions: 'Actions',
  actionFailed: 'That did not work. Try again.',
  readOnly: 'View-only: your trial or subscription has ended. Choose a plan to make changes.',
  theme: {
    darkMode: 'Dark mode',
    toLight: 'Switch to light mode',
    toDark: 'Switch to dark mode',
    appearance: 'Appearance',
    light: 'Light',
    dark: 'Dark',
    device: 'Device',
  },
};
export type UiText = typeof UI_TEXT_EN;

const Ctx = createContext<UiText>(UI_TEXT_EN);

export function UiTextProvider({ value, children }: { value: UiText; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useUiText = (): UiText => useContext(Ctx);
