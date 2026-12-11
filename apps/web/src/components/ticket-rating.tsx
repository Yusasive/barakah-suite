'use client';
import { Button, Icon, TextAreaField, useToast } from '@barakah/ui';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';

const WORDS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent'];

/** "How did we do?" on a resolved ticket: 1 to 5 stars and an optional comment, which can be changed later */
export function TicketRating({
  ticketId,
  rating,
  comment,
  onRated,
}: {
  ticketId: string;
  rating: number | null;
  comment: string | null;
  onRated: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(rating === null);
  const [stars, setStars] = useState(rating ?? 0);
  const [note, setNote] = useState(comment ?? '');
  const [busy, setBusy] = useState(false);

  if (!editing && rating !== null)
    return (
      <div className="ticket-rating done">
        <span>
          You rated this <strong>{rating} out of 5</strong> ({WORDS[rating]}).
          {comment && <span className="muted"> “{comment}”</span>}
        </span>
        <button type="button" className="link small" onClick={() => setEditing(true)}>
          Change
        </button>
      </div>
    );

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!stars) return;
    setBusy(true);
    try {
      await api(`/support/tickets/${ticketId}/rating`, {
        method: 'POST',
        body: { rating: stars, comment: note.trim() || undefined },
      });
      toast('Thank you. Your rating helps us improve.', 'success');
      setEditing(false);
      onRated();
    } catch (err) {
      toast((err as Error).message, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ticket-rating" onSubmit={save}>
      <strong>How did we do?</strong>
      <div className="rate-stars" role="radiogroup" aria-label="Your rating, 1 to 5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n}: ${WORDS[n]}`}
            className={`rate-star${n <= stars ? ' on' : ''}`}
            onClick={() => setStars(n)}
          >
            <Icon name="star" />
          </button>
        ))}
        {stars > 0 && <span className="small muted">{WORDS[stars]}</span>}
      </div>
      <TextAreaField
        label="Anything to add?"
        rows={2}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        hint="Optional."
      />
      <div className="actions" style={{ justifyContent: 'flex-end' }}>
        <Button type="submit" small loading={busy} disabled={!stars}>
          Send rating
        </Button>
      </div>
    </form>
  );
}
