'use client';
import { SelectField } from '@barakah/ui';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';

/**
 * Who made the sale. Starts empty: a name chosen here is printed on the receipt, and with nothing chosen the receipt simply has no
 * sales person on it. The list is the team, so a person who may not take payments is never offered it.
 */
export function SalesPersonSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const { can } = useSession();
  const team = useApi<{ people: Array<{ id: string; name: string }> }>(
    '/accounting/sales-people',
    undefined,
    { enabled: can('accounting:quick_sale:create') || can('accounting:payment:create') },
  );
  if (!team.data) return null;
  return (
    <SelectField
      label="Sales person"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      hint="Optional. The name is put on the receipt."
    >
      <option value="">None</option>
      {team.data.people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </SelectField>
  );
}
