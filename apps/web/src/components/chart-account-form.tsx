'use client';
import { Alert, Button, Modal, SelectField, TextField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/messages';
import type { ChartAccount } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

const TYPES: Array<[ChartAccount['type'], string]> = [
  ['asset', 'Asset'],
  ['liability', 'Liability'],
  ['equity', 'Equity'],
  ['income', 'Income'],
  ['expense', 'Expense'],
];

/** Adds an account, or edits one. What may change depends on whether the account has been posted to or the system relies on it. */
export function ChartAccountForm({
  open,
  onClose,
  accounts,
  account,
  parentId: presetParent,
}: {
  open: boolean;
  onClose: () => void;
  accounts: ChartAccount[];
  account?: ChartAccount;
  parentId?: string;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [code, setCode] = useState(account?.code ?? '');
  const [name, setName] = useState(account?.name ?? '');
  const [parentId, setParentId] = useState(account?.parentId ?? presetParent ?? '');
  const parent = accounts.find((a) => a.id === parentId);
  const [ownType, setType] = useState<ChartAccount['type']>(account?.type ?? 'asset');
  const type = parent?.type ?? ownType;
  const [group, setGroup] = useState(account?.isGroup ?? false);
  const [tried, setTried] = useState(false);
  const s = useSubmit();
  const editing = Boolean(account);
  const codeLocked = editing && (account!.isSystem || account!.isMapped || account!.hasPostings);
  const bad = {
    code: !/^[0-9A-Za-z.-]{2,12}$/.test(code.trim()),
    name: name.trim().length < 2,
  };
  const parents = accounts.filter(
    (a) => a.isGroup && a.isActive && a.type === type && a.id !== account?.id,
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (bad.code || bad.name) return;
    void s.run(async () => {
      if (editing)
        await api(`/accounting/accounts/${account!.id}`, {
          method: 'PATCH',
          body: {
            ...(codeLocked ? {} : { code: code.trim() }),
            name: name.trim(),
            ...((account!.isSystem && !account!.isGroup) || parentId === (account!.parentId ?? '')
              ? {}
              : { parentId: parentId || null }),
          },
        });
      else
        await api('/accounting/accounts', {
          method: 'POST',
          body: {
            code: code.trim(),
            name: name.trim(),
            type,
            ...(parentId ? { parentId } : {}),
            isGroup: group,
          },
        });
      await qc.invalidateQueries();
      toast(editing ? 'Account saved' : 'Account added');
      onClose();
    });
  };
  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit ${account!.code}` : 'New account'}>
      <form onSubmit={submit} noValidate>
        {Boolean(s.error) && <Alert tone="danger">{messageFor(s.error)}</Alert>}
        <div className="form-grid">
          <TextField
            label="Account code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            disabled={codeLocked}
            required
            hint={
              codeLocked
                ? 'This account has been posted to or is used by the system, so its code is fixed.'
                : 'Unique, for example 1111.'
            }
            error={tried && bad.code ? 'Use 2 to 12 letters, digits, dots or dashes.' : undefined}
          />
          <TextField
            label="Account name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={120}
            error={tried && bad.name ? 'Give it a name.' : undefined}
          />
          <SelectField
            label="Kind"
            value={type}
            onChange={(e) => setType(e.target.value as ChartAccount['type'])}
            disabled={editing || Boolean(parent)}
            hint={parent ? 'It takes the kind of its parent.' : undefined}
          >
            {TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Under"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            disabled={editing && account!.isSystem && !account!.isGroup}
            hint="Only group accounts can hold others."
          >
            <option value="">No parent (top level)</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} {p.name}
              </option>
            ))}
          </SelectField>
          {!editing && (
            <SelectField
              label="This account is"
              value={group ? 'group' : 'post'}
              onChange={(e) => setGroup(e.target.value === 'group')}
              hint={
                group
                  ? 'A heading that holds other accounts. Nothing is posted to it.'
                  : 'Transactions are posted to it.'
              }
            >
              <option value="post">An account to post to</option>
              <option value="group">A group that holds other accounts</option>
            </SelectField>
          )}
        </div>
        <div className="modal-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            {editing ? 'Save' : 'Add account'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
