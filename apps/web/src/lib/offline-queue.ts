/**
 * Sales made while the connection is down. They are kept on this device (IndexedDB), each with the same one-time key the server uses to
 * recognise a repeat, so sending one twice, or after a doubtful network, can never record it twice. Only quick sales are queued: they are
 * complete on their own. Anything that needs the server's answer first (a number, a balance, an approval) is not queued.
 */
export interface QueuedSale {
  /** The idempotency key, which is also the record's identity. */
  key: string;
  /** Whose device session made it. A queue is only ever sent by the same person. */
  userId: string;
  tenantId: string;
  createdAt: string;
  /** What was sold and how it was paid, exactly as it will be sent. */
  body: unknown;
  /** For the list on screen: the total in kobo, as text. */
  total: string;
  method: string;
  /** Set when the server refused it, with the reason in words. A refused sale is kept for the person to read, and is never resent by itself. */
  refused?: string;
}

const DB = 'barakah-offline';
const STORE = 'sales';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no storage'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function run<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const queueSale = (s: QueuedSale) =>
  run('readwrite', (st) => st.put(s)).then(() => undefined);
export const removeSale = (key: string) =>
  run('readwrite', (st) => st.delete(key)).then(() => undefined);
export async function listSales(userId: string, tenantId: string): Promise<QueuedSale[]> {
  const all = await run<QueuedSale[]>('readonly', (st) => st.getAll());
  return all
    .filter((s) => s.userId === userId && s.tenantId === tenantId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export const markRefused = async (key: string, why: string) => {
  const cur = await run<QueuedSale | undefined>('readonly', (st) => st.get(key));
  if (cur) await queueSale({ ...cur, refused: why });
};

export type SendResult = 'sent' | 'refused' | 'retry';
/**
 * Sends what is waiting, oldest first. Stops at the first failure to reach the server (the rest would fail too, and order is kept).
 * `send` returns 'sent', 'refused' (the server said no: keep it, with its reason, for a person to read) or 'retry' (could not reach it).
 */
export async function flush(
  userId: string,
  tenantId: string,
  send: (s: QueuedSale) => Promise<SendResult>,
): Promise<{ sent: number; refused: number; left: number }> {
  let sent = 0;
  let refused = 0;
  for (const s of await listSales(userId, tenantId)) {
    if (s.refused) continue;
    const r = await send(s);
    if (r === 'retry') break;
    if (r === 'sent') {
      await removeSale(s.key);
      sent++;
    } else refused++;
  }
  const left = (await listSales(userId, tenantId)).length;
  return { sent, refused, left };
}
