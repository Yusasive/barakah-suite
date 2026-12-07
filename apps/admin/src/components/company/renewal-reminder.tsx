'use client';
import { TextAreaField } from '@barakah/ui';
import { useState } from 'react';
import { act } from '@/lib/api';
import { ActionForm } from './action-form';

interface Result {
  selected: number;
  sent: number;
  failed: Array<{ id: string; name: string }>;
  skipped: Array<{ id: string; name: string; reason: string }>;
}

/** What happened, in a sentence: how many went out, and each business left out with the reason. */
export function reminderSummary(r: Result): string {
  const parts = [`Sent ${r.sent} reminder${r.sent === 1 ? '' : 's'}.`];
  if (r.skipped.length)
    parts.push(`Not sent to ${r.skipped.map((s) => `${s.name} (${s.reason})`).join(', ')}.`);
  if (r.failed.length)
    parts.push(
      `Could not deliver to ${r.failed.map((f) => f.name).join(', ')}; you can try again.`,
    );
  return parts.join(' ');
}

/**
 * Sends each owner a renewal reminder worded for where the business stands: trial or plan ending soon, payment
 * overdue, or expired. Used for one business and for the ticked ones in the list.
 */
export function RenewalReminderForm({
  ids,
  title,
  onClose,
  onDone,
}: {
  ids: string[];
  title: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState('');
  return (
    <ActionForm
      title={title}
      sub="Each owner gets an e-mail that says when the trial or plan ends (or ended) and links to renew. Businesses with nothing due, or reminded by staff in the last day, are left out. Recorded in the staff record."
      consequence="This sends real e-mail straight away. The automatic reminders still go out on their own schedule."
      noReason
      submit="Send reminder"
      done="Reminders sent"
      doneFrom={(r) => reminderSummary(r as Result)}
      onClose={onClose}
      onDone={onDone}
      run={() =>
        act<Result>('POST', '/admin/companies-bulk/renewal-reminder', {
          ids,
          ...(note.trim() ? { note: note.trim() } : {}),
        })
      }
    >
      <TextAreaField
        label="Add a note (optional)"
        hint="Added to the end of the e-mail, for example a number to call or a renewal offer."
        rows={3}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
    </ActionForm>
  );
}
