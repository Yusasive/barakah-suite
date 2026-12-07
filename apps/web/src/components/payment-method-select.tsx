'use client';
import { SelectField } from '@barakah/ui';
import { useEffect, useRef } from 'react';
import { METHOD_LABEL } from '@/lib/methods';
import { useApi } from '@/lib/queries';

export interface PaymentMethodOption {
  id: string;
  name: string;
  kind: string;
  description: string | null;
  isActive: boolean;
  isDefault: boolean;
  timesUsed: number;
}
/** What a form records: the business's method (empty when the list is not available) and the kind it posts as. */
export interface PickedMethod {
  id: string;
  kind: string;
}

export function usePaymentMethods() {
  return useApi<{ methods: PaymentMethodOption[] }>('/accounting/payment-methods', undefined, {
    staleTime: 5 * 60_000,
  });
}

/** The name to show for a recorded payment: the business's own name when there is one. */
export const methodName = (p: { method: string; methodName?: string | null }) =>
  p.methodName ?? METHOD_LABEL[p.method] ?? p.method;

/**
 * Picks one of the business's own payment methods, starting a new payment from the business's default. It follows `kind` too: when another control changes the kind (the
 * "Cash on hand" choice under Paid into), it moves to the business's method of that kind. Without the list (offline,
 * or not loaded yet) it offers the built-in kinds, which the API accepts as they are.
 */
export function PaymentMethodSelect({
  value,
  kind,
  onChange,
  label = 'Paid by',
  startFrom = 'default',
}: {
  value: string;
  kind: string;
  onChange: (m: PickedMethod) => void;
  label?: string;
  /** Where a new payment starts: the business's default method, or its method of the `kind` passed (the till starts on cash). */
  startFrom?: 'default' | 'kind';
}) {
  const q = usePaymentMethods();
  const methods = q.data?.methods ?? [];

  const started = useRef(false);
  useEffect(() => {
    if (!methods.length) return;
    // a new payment starts from the business's default method
    if (startFrom === 'default' && !started.current && !value) {
      started.current = true;
      const d = methods.find((m) => m.isDefault) ?? methods[0]!;
      onChange({ id: d.id, kind: d.kind });
      return;
    }
    const current = methods.find((m) => m.id === value);
    if (current && current.kind === kind) {
      started.current = true;
      return;
    }
    // move to a method of the kind wanted: the default if it is that kind, else the first
    const match =
      methods.find((m) => m.isDefault && m.kind === kind) ?? methods.find((m) => m.kind === kind);
    if (match) {
      started.current = true;
      onChange({ id: match.id, kind: match.kind });
    } else if (value) {
      // the business has no method of this kind: record the kind as it is
      onChange({ id: '', kind });
    }
  }, [methods, value, kind, onChange, startFrom]);

  if (!methods.length)
    return (
      <SelectField
        label={label}
        value={kind}
        onChange={(e) => onChange({ id: '', kind: e.target.value })}
      >
        {Object.entries(METHOD_LABEL).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </SelectField>
    );
  return (
    <SelectField
      label={label}
      value={value}
      onChange={(e) => {
        const m = methods.find((x) => x.id === e.target.value);
        if (m) onChange({ id: m.id, kind: m.kind });
      }}
    >
      {!value && <option value="">{METHOD_LABEL[kind] ?? kind}</option>}
      {methods.map((m) => (
        <option key={m.id} value={m.id}>
          {m.name}
        </option>
      ))}
    </SelectField>
  );
}
