'use client';
import { percentToBp } from '@/lib/invoice-form';

export const STANDARD_VAT = '7.5';

export function VatToggle({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (vatPercent: string) => void;
  label: string;
}) {
  const on = (percentToBp(value) ?? 0) > 0;
  return (
    <label className="vat-toggle">
      <input
        type="checkbox"
        checked={on}
        aria-label={label}
        onChange={() => onChange(on ? '0' : STANDARD_VAT)}
      />
      <span>{on ? `${value}%` : 'None'}</span>
    </label>
  );
}
