'use client';
import { Button, Icon, SelectField, TextAreaField, TextField } from '@barakah/ui';
import { useState } from 'react';
import { act } from '@/lib/api';
import type { Facets } from '@/lib/companies';
import { ActionForm } from './action-form';
import { RenewalReminderForm } from './renewal-reminder';

type Mode = 'tag' | 'untag' | 'assign' | 'email' | 'remind';

export function BulkBar({
  ids,
  permissions,
  staff,
  clear,
  onDone,
}: {
  ids: string[];
  permissions: string[];
  staff: Facets['staff'];
  clear: () => void;
  onDone: () => void;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [tag, setTag] = useState('');
  const [who, setWho] = useState('');
  const [subject, setSubject] = useState('');
  const [text, setText] = useState('');
  const canNote = permissions.includes('notes:write');
  const canMail = permissions.includes('bulk:email');
  const close = () => setMode(null);
  const n = `${ids.length} business${ids.length === 1 ? '' : 'es'}`;

  return (
    <div className="toolbar" role="group" aria-label="Actions for the ticked businesses">
      <strong>{n} ticked</strong>
      {canNote && (
        <>
          <Button type="button" small variant="secondary" onClick={() => setMode('tag')}>
            <Icon name="tag" size="sm" /> Add tag
          </Button>
          <Button type="button" small variant="secondary" onClick={() => setMode('untag')}>
            Remove tag
          </Button>
          <Button type="button" small variant="secondary" onClick={() => setMode('assign')}>
            <Icon name="user-check" size="sm" /> Give to someone
          </Button>
        </>
      )}
      {canMail && (
        <Button type="button" small variant="secondary" onClick={() => setMode('email')}>
          <Icon name="mail" size="sm" /> E-mail owners
        </Button>
      )}
      {canMail && (
        <Button type="button" small variant="secondary" onClick={() => setMode('remind')}>
          <Icon name="bell" size="sm" /> Send renewal reminder
        </Button>
      )}
      <Button type="button" small variant="ghost" onClick={clear}>
        Clear
      </Button>

      {(mode === 'tag' || mode === 'untag') && (
        <ActionForm
          title={`${mode === 'tag' ? 'Add a tag to' : 'Remove a tag from'} ${n}`}
          noReason
          submit={mode === 'tag' ? 'Add tag' : 'Remove tag'}
          done="Tags updated"
          onClose={close}
          onDone={() => {
            clear();
            onDone();
          }}
          run={() =>
            act('POST', '/admin/companies-bulk/tags', {
              ids,
              tag,
              mode: mode === 'tag' ? 'add' : 'remove',
            })
          }
        >
          <TextField
            label="Tag"
            value={tag}
            maxLength={30}
            onChange={(e) => setTag(e.target.value)}
          />
        </ActionForm>
      )}
      {mode === 'assign' && (
        <ActionForm
          title={`Give ${n} to a staff member`}
          noReason
          submit="Give"
          done="Updated"
          onClose={close}
          onDone={() => {
            clear();
            onDone();
          }}
          run={() => act('POST', '/admin/companies-bulk/assign', { ids, staffId: who || null })}
        >
          <SelectField label="Staff member" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Nobody</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
        </ActionForm>
      )}
      {mode === 'remind' && (
        <RenewalReminderForm
          ids={ids}
          title={`Remind the owners of ${n} to renew`}
          onClose={close}
          onDone={() => {
            clear();
            onDone();
          }}
        />
      )}
      {mode === 'email' && (
        <ActionForm
          title={`E-mail the owners of ${n}`}
          sub="One plain message to each owner. At most 50 businesses at a time. Recorded in the staff record."
          consequence="This sends real e-mail straight away and cannot be taken back."
          noReason
          submit="Send"
          danger
          done="E-mails sent"
          onClose={close}
          onDone={() => {
            clear();
            onDone();
          }}
          run={() => act('POST', '/admin/companies-bulk/email', { ids, subject, text })}
        >
          <TextField
            label="Subject"
            value={subject}
            maxLength={120}
            onChange={(e) => setSubject(e.target.value)}
          />
          <TextAreaField
            label="Message"
            hint="Each owner is greeted by name."
            rows={5}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </ActionForm>
      )}
    </div>
  );
}
