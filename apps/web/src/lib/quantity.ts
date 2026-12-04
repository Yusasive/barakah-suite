export const milliText = (m: string): string => {
  const v = BigInt(m);
  const f = (v % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${v / 1000n}${f ? `.${f}` : ''}`;
};
export const isQuantityText = (t: string): boolean => /^\d{1,9}(\.\d{1,3})?$/.test(t.trim());

export const toMilliExact = (t: string): bigint | null => {
  const x = t.trim();
  if (!isQuantityText(x)) return null;
  const [w, f = ''] = x.split('.');
  return BigInt(w!) * 1000n + BigInt(f.padEnd(3, '0'));
};
