'use client';
import { ImportCsv } from '@/components/csv-import';
import { ExportCsv } from '@/components/list-export';
import { Alert, Button, EmptyState, Money, PageHead, Skeleton, useToast } from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ItemModal } from '@/components/item-modal';
import { StockModal, stockText } from '@/components/stock-modal';
import { Pager, PartyCell, SearchBox } from '@/components/list-kit';
import { api } from '@/lib/api';
import { bpToPercent } from '@/lib/invoice-form';
import { useApi } from '@/lib/queries';
import { useSession } from '@/lib/session';
import type { Item } from '@/lib/types';
import { useDebounced } from '@/lib/use-debounced';
import { useSubmit } from '@/lib/use-submit';

const PAGE = 20;

export default function ItemsPage() {
  const { can } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim());
  const [retired, setRetired] = useState(false);
  const [offset, setOffset] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [stocking, setStocking] = useState<Item | null>(null);
  const q = useApi<{ items: Item[]; more: boolean }>('/accounting/items', {
    search: term,
    active: retired ? 'false' : 'true',
    limit: PAGE,
    offset,
  });
  const s = useSubmit();
  const edit = can('accounting:item:edit');

  const setActive = (it: Item, isActive: boolean) =>
    void s.run(async () => {
      await api(`/accounting/items/${it.id}`, { method: 'PATCH', body: { isActive } });
      await qc.invalidateQueries();
      toast(isActive ? `${it.name} is back on the list` : `${it.name} was retired`);
    });

  return (
    <>
      <PageHead
        title="Items"
        sub="Products and services you sell. Pick them when you write an invoice; you can always type something else."
        actions={
          <div className="actions">
            <ExportCsv
              preset="items"
              query={{ search: term, active: retired ? 'false' : 'true' }}
            />
            <ImportCsv kind="items" />
            {can('accounting:item:create') && (
              <Button onClick={() => setAdding(true)}>Add item</Button>
            )}
          </div>
        }
      />
      <ItemModal open={adding} onClose={() => setAdding(false)} />
      <ItemModal
        item={editing ?? undefined}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      {stocking && (
        <StockModal item={stocking} canAdjust={edit} onClose={() => setStocking(null)} />
      )}
      <div className="toolbar">
        <SearchBox
          value={search}
          onChange={(v) => {
            setSearch(v);
            setOffset(0);
          }}
          placeholder="Name, code or description"
        />
        <label className="check">
          <input
            type="checkbox"
            checked={retired}
            onChange={(e) => {
              setRetired(e.target.checked);
              setOffset(0);
            }}
          />{' '}
          Show retired
        </label>
      </div>
      {q.isPending ? (
        <Skeleton lines={5} />
      ) : q.isError ? (
        <Alert tone="danger">{q.error.message}</Alert>
      ) : q.data.items.length === 0 ? (
        <EmptyState
          icon="package"
          title={term ? 'No item matches' : retired ? 'No retired items' : 'No items yet'}
        >
          {term
            ? 'Try another word.'
            : retired
              ? 'Items you retire appear here, and can be brought back.'
              : 'Add what you sell once, with its price and VAT, and pick it on every invoice.'}
        </EmptyState>
      ) : (
        <>
          <div className="table-wrap stack" tabIndex={0} role="region" aria-label="Items">
            <table className="table">
              <caption className="visually-hidden">Items</caption>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Code</th>
                  <th>UOM</th>
                  <th className="num-col">In stock</th>
                  <th className="num-col">Sales price</th>
                  <th className="num-col">Cost price</th>
                  <th className="num-col">VAT</th>
                  {edit && (
                    <th>
                      <span className="visually-hidden">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((it) => (
                  <tr key={it.id}>
                    <td>
                      <PartyCell name={it.name} id={`item-${it.id}`} />
                    </td>
                    <td>{it.sku ?? '—'}</td>
                    <td>{it.unit ?? '—'}</td>
                    <td className="num-col" data-testid={`stock-${it.id}`}>
                      {it.trackStock ? (
                        <button type="button" className="link" onClick={() => setStocking(it)}>
                          {stockText(it.stockMilli)}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="num-col">
                      <Money kobo={it.unitPrice} />
                    </td>
                    <td className="num-col">
                      {it.costPrice ? <Money kobo={it.costPrice} /> : '—'}
                    </td>
                    <td className="num-col">{bpToPercent(it.taxRateBp)}%</td>
                    {edit && (
                      <td>
                        {it.isActive ? (
                          <>
                            <Button small variant="ghost" onClick={() => setEditing(it)}>
                              Edit
                            </Button>
                            <Button small variant="ghost" onClick={() => setActive(it, false)}>
                              Retire
                            </Button>
                          </>
                        ) : (
                          <Button small variant="secondary" onClick={() => setActive(it, true)}>
                            Bring back
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            offset={offset}
            shown={q.data.items.length}
            size={PAGE}
            more={q.data.more}
            onChange={setOffset}
          />
        </>
      )}
    </>
  );
}
