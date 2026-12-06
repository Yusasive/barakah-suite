import { randomBytes } from 'node:crypto';

/**
 * An API key: `bk_` + the key's id and its company's id (so the company is known before any lookup, and row
 * security applies to it) + `.` + 32 random bytes. Only a sha256 of the whole key is stored.
 */
const PREFIX = 'bk_';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const toBytes = (uuid: string) => Buffer.from(uuid.replace(/-/g, ''), 'hex');
const toUuid = (b: Buffer) => {
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

export function makeApiKey(keyId: string, tenantId: string): { key: string; prefix: string } {
  const ids = Buffer.concat([toBytes(keyId), toBytes(tenantId)]).toString('base64url');
  const key = `${PREFIX}${ids}.${randomBytes(32).toString('base64url')}`;
  return { key, prefix: key.slice(0, PREFIX.length + 10) };
}

export const looksLikeApiKey = (token: string) => token.startsWith(PREFIX);

export function parseApiKey(token: string): { keyId: string; tenantId: string } | null {
  if (!token.startsWith(PREFIX) || token.length > 200) return null;
  const [ids, secret] = token.slice(PREFIX.length).split('.');
  if (!ids || !secret || secret.length < 40) return null;
  const b = Buffer.from(ids, 'base64url');
  if (b.length !== 32) return null;
  const keyId = toUuid(b.subarray(0, 16));
  const tenantId = toUuid(b.subarray(16));
  return UUID.test(keyId) && UUID.test(tenantId) ? { keyId, tenantId } : null;
}
