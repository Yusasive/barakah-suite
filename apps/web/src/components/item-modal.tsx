'use client';
import {
  Alert,
  Button,
  formatNaira,
  Modal,
  parseNairaToKobo,
  SelectField,
  TextField,
  useToast,
} from '@barakah/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { bpToPercent } from '@/lib/invoice-form';
import type { Item } from '@/lib/types';
import { useSubmit } from '@/lib/use-submit';

/** Adds a product or service to the price list, or changes one. */
export function ItemModal({
  item,
  open,
  onClose,
}: {
  item?: Item;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title={item ? `Edit ${item.name}` : 'New item'} wide>
      {open && <ItemForm item={item} onClose={onClose} />}
    </Modal>
  );
}

function ItemForm({ item, onClose }: { item?: Item; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({
    name: item?.name ?? '',
    description: item?.description ?? '',
    sku: item?.sku ?? '',
    unit: item?.unit ?? '',
    price: item ? formatNaira(item.unitPrice, { symbol: false }) : '',
    cost: item?.costPrice ? formatNaira(item.costPrice, { symbol: false }) : '',
    vat: item ? bpToPercent(item.taxRateBp) : '7.5',
    track: item?.trackStock ? 'yes' : 'no',
  });
  const [tried, setTried] = useState(false);
  const s = useSubmit();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const kobo = parseNairaToKobo(f.price);
  const costKobo = f.cost.trim() === '' ? null : parseNairaToKobo(f.cost);
  const costOk = f.cost.trim() === '' || costKobo !== null;
  const vat = f.vat.trim() === '' ? 0 : Number(f.vat);
  const vatOk = Number.isFinite(vat) && vat >= 0 && vat <= 100;
  const nameOk = f.name.trim().length >= 2;
  const clash = s.error instanceof ApiError && s.error.code === 'DUPLICATE_ITEM';

  const save = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!nameOk || kobo === null || !vatOk || !costOk) return;
    void s.run(async () => {
      const body = {
        name: f.name.trim(),
        description: f.description.trim(),
        sku: f.sku.trim(),
        unit: f.unit.trim(),
        unitPrice: String(kobo),
        costPrice: costKobo === null ? null : String(costKobo),
        taxRateBp: Math.round(vat * 100),
        trackStock: f.track === 'yes',
      };
      if (item) await api(`/accounting/items/${item.id}`, { method: 'PATCH', body });
      else await api('/accounting/items', { method: 'POST', body });
      await qc.invalidateQueries();
      onClose();
      toast(item ? 'Item saved' : 'Item added');
    });
  };

  return (
    <>
      {s.message && <Alert tone={clash ? 'warning' : 'danger'}>{s.message}</Alert>}
      <form onSubmit={save} noValidate>
        <div className="form-grid">
          <TextField
            label="Name"
            value={f.name}
            onChange={set('name')}
            required
            error={tried && !nameOk ? 'Give it a name of at least two letters' : undefined}
          />
          <TextField
            label="Price (₦)"
            inputMode="decimal"
            value={f.price}
            onChange={set('price')}
            required
            hint="What one costs the customer, before VAT"
            error={tried && kobo === null ? 'Enter an amount such as 2,500 or 2500.50' : undefined}
          />
          <TextField
            label="Cost price (₦)"
            inputMode="decimal"
            value={f.cost}
            onChange={set('cost')}
            hint="What it costs you to buy, if you buy it. Suggested on supplier bills"
            error={tried && !costOk ? 'Enter an amount such as 1,800 or leave it empty' : undefined}
          />
          <TextField
            label="VAT (%)"
            inputMode="decimal"
            value={f.vat}
            onChange={set('vat')}
            hint="7.5 is the standard rate; use 0 if it carries none"
            error={tried && !vatOk ? 'Enter a number from 0 to 100' : undefined}
          />
          <TextField
            label="Unit of measure (UOM)"
            value={f.unit}
            onChange={set('unit')}
            list="item-units"
            maxLength={30}
            autoComplete="off"
            placeholder="bag, kg, carton, hour"
            hint="What one of it is counted in. Shown on the price list and in stock."
          />
          <datalist id="item-units">
            {[
              'pcs',
              'bag',
              'carton',
              'box',
              'kg',
              'g',
              'litre',
              'dozen',
              'pack',
              'roll',
              'metre',
              'hour',
              'day',
              'service',
            ].map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
          <SelectField
            label="Count this item in stock?"
            value={f.track}
            onChange={set('track')}
            hint={
              f.track === 'yes'
                ? 'Purchases add to it and sales take from it. Set the opening quantity with Adjust stock after saving.'
                : 'Choose this for goods you hold. Leave it off for services.'
            }
          >
            <option value="no">No, it is a service or not counted</option>
            <option value="yes">Yes, keep a quantity in stock</option>
          </SelectField>
          <TextField
            label="Code"
            value={f.sku}
            onChange={set('sku')}
            hint="Your own reference, if you use one"
          />
          <TextField label="Description" value={f.description} onChange={set('description')} />
        </div>
        <div className="modal-actions">
          <Button allowReadOnly type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={s.pending}>
            {item ? 'Save' : 'Add item'}
          </Button>
        </div>
      </form>
    </>
  );
}
