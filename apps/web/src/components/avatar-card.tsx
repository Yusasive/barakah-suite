'use client';
import { Alert, Button, Card, useToast } from '@barakah/ui';
import { useRef, useState } from 'react';
import { ConfirmDialog } from './confirm';
import { MyAvatar } from './avatar';
import { api } from '@/lib/api';
import { prepareAvatar, problemWith } from '@/lib/avatar-image';
import { useSession } from '@/lib/session';
import { useSubmit } from '@/lib/use-submit';

/** Your profile picture: shown beside your name in the top bar and in your team's list. Cropped to a square and shrunk here, then sent. */
export function AvatarCard() {
  const { state, reload } = useSession();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const s = useSubmit();
  if (state.status !== 'ready') return null;
  const has = state.me.hasAvatar;

  const choose = async (file: File | undefined) => {
    setProblem(null);
    if (!file) return;
    const bad = problemWith(file);
    if (bad) {
      setProblem(bad);
    } else {
      setPreparing(true);
      try {
        const { dataBase64 } = await prepareAvatar(file);
        await s.run(async () => {
          await api('/me/avatar', { method: 'PUT', body: { dataBase64 } });
          await reload();
          toast('Photo saved');
        });
      } catch (e) {
        setProblem(e instanceof Error ? e.message : 'That picture could not be used.');
      } finally {
        setPreparing(false);
      }
    }
    if (input.current) input.current.value = ''; // so choosing the same file again still counts
  };

  return (
    <Card title="Your photo">
      {problem && <Alert tone="warning">{problem}</Alert>}
      {s.message && <Alert tone="danger">{s.message}</Alert>}
      <div className="avatar-card">
        <MyAvatar className="avatar-xl" />
        <div className="avatar-card-body">
          <p className="muted small">
            Shown beside your name at the top of every page, and in your team&apos;s list. Any photo
            works: we crop the middle into a square and make it small.
          </p>
          <div className="row-actions">
            <label className="btn btn-secondary" aria-busy={preparing || s.pending}>
              {preparing || s.pending ? 'Saving…' : has ? 'Change photo' : 'Upload photo'}
              <input
                ref={input}
                className="visually-hidden"
                type="file"
                accept="image/*"
                disabled={preparing || s.pending}
                onChange={(e) => void choose(e.target.files?.[0])}
              />
            </label>
            {has && (
              <Button variant="ghost" onClick={() => setRemoving(true)}>
                Remove
              </Button>
            )}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={removing}
        title="Remove your photo?"
        confirmLabel="Remove photo"
        keepLabel="Keep it"
        pending={s.pending}
        error={s.message ?? undefined}
        onClose={() => setRemoving(false)}
        onConfirm={() =>
          void s.run(async () => {
            await api('/me/avatar', { method: 'DELETE' });
            setRemoving(false);
            await reload();
            toast('Photo removed');
          })
        }
      >
        Your initials are shown instead. You can add a photo again at any time.
      </ConfirmDialog>
    </Card>
  );
}
