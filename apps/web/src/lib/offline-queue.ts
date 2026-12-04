export interface QueuedSale {
  key: string;

  userId: string;
  tenantId: string;
  createdAt: string;

  body: unknown;

  total: string;
  method: string;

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
