export interface SentLine {
  status: 'dispatched' | 'partially_delivered' | 'delivered';
  quantity: bigint;
  delivered: bigint | null;
}

export function committed(sent: SentLine[]): bigint {
  return sent.reduce(
    (s, l) => s + (l.status === 'dispatched' ? l.quantity : (l.delivered ?? 0n)),
    0n,
  );
}

export function remaining(invoiced: bigint, sent: SentLine[]): bigint {
  const r = invoiced - committed(sent);
  return r > 0n ? r : 0n;
}

export function deliveryStatus(
  lines: Array<{ quantity: bigint; delivered: bigint }>,
): 'delivered' | 'partially_delivered' {
  return lines.every((l) => l.delivered === l.quantity) ? 'delivered' : 'partially_delivered';
}
