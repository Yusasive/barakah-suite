'use client';
import { Alert, Button, Card, SelectField, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useApi } from '@/lib/queries';
import { useSubmit } from '@/lib/use-submit';

type Method = 'weighted_average' | 'fifo' | 'lifo' | 'fefo';

const LABEL: Record<Method, string> = {
  weighted_average: 'Weighted average',
  fifo: 'FIFO: first in, first out',
  lifo: 'LIFO: last in, first out',
  fefo: 'FEFO: first to expire, first out',
};

const EXPLAIN: Record<Method, string> = {
  weighted_average:
    'Every unit costs the average of what you paid for the stock on hand. Simple and steady; prices that change a lot even out.',
  fifo: 'The oldest stock goes out first, at what it cost. What is left on the shelf is valued at your most recent prices.',
  lifo: 'The newest stock goes out first, at what it cost. Cost of goods sold follows your latest prices. Note that IFRS does not allow LIFO for published accounts.',
  fefo: 'The batch that expires soonest goes out first, at what it cost. Best for food, medicine and anything with an expiry date.',
};

export function CostingMethodCard({ canEdit }: { canEdit: boolean }) {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useApi<{ costingMethod: Method }>('/org/settings');
  const [picked, setPicked] = useState<Method | null>(null);
  const save = useSubmit();
  const current = q.data?.costingMethod;
  const value = picked ?? current ?? 'weighted_average';
  const changed = Boolean(current) && value !== current;

  return (
    <Card title="Stock costing method">
      <p className="muted small">
        How stock leaving is valued, for cost of goods sold and what is left in stock. Every receipt
        is kept as a batch with its cost and expiry date, so you can change this later; stock
        already sold keeps its cost.
      </p>
      {q.isError && <Alert tone="danger">{q.error.message}</Alert>}
      <SelectField
        label="Method"
        value={value}
        onChange={(e) => setPicked(e.target.value as Method)}
        disabled={!canEdit || q.isPending}
      >
        {(Object.keys(LABEL) as Method[]).map((m) => (
          <option key={m} value={m}>
            {LABEL[m]}
          </option>
        ))}
      </SelectField>
      <p className="small">{EXPLAIN[value]}</p>
      {value === 'weighted_average' && (
        <p className="muted small">
          Batches that expire soonest still go out first, so the expiry report stays accurate.
        </p>
      )}
      {canEdit && (
        <Button
          loading={save.pending}
          disabled={!changed}
          onClick={() =>
            void save.run(async () => {
              await api('/org/settings', { method: 'PATCH', body: { costingMethod: value } });
              setPicked(null);
              await qc.invalidateQueries();
              toast(`Stock is now costed by ${LABEL[value]}`);
            })
          }
        >
          Save method
        </Button>
      )}
    </Card>
  );
}
