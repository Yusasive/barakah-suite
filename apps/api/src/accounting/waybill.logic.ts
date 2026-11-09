/** Pure rules for waybills (PRD ACC-049). Quantities are thousandths, as on invoices. */

export interface SentLine {
  /** Dispatched and not yet confirmed counts in full; once confirmed, only what was really delivered counts, so a shortfall can be sent again. */
  status: 'dispatched' | 'partially_delivered' | 'delivered';
  quantity: bigint;
  delivered: bigint | null;
}

/** How much of an invoice line is spoken for by waybills already dispatched. */
export function committed(sent: SentLine[]): bigint {
  return sent.reduce(
    (s, l) => s + (l.status === 'dispatched' ? l.quantity : (l.delivered ?? 0n)),
    0n,
  );
}

/** What may still be put on a new waybill for an invoice line. Never negative. */
export function remaining(invoiced: bigint, sent: SentLine[]): bigint {
  const r = invoiced - committed(sent);
  return r > 0n ? r : 0n;
}

/** Delivered everything that was sent, or some of it. A line with no confirmation counts as nothing delivered. */
export function deliveryStatus(
  lines: Array<{ quantity: bigint; delivered: bigint }>,
): 'delivered' | 'partially_delivered' {
  return lines.every((l) => l.delivered === l.quantity) ? 'delivered' : 'partially_delivered';
}
