/**
 * Keeps secrets out of the audit log (PRD AUD-004). Applied to everything before it is written, by key name and by
 * the shape of the value, because a secret can arrive under an innocent-looking key.
 */
const SECRET_KEY =
  /pass(word|phrase)?|secret|token|authorization|cookie|api[_-]?key|private[_-]?key|otp|recovery|cvv|cvc|card[_-]?(number|no)|^pin$|bvn|^nin$|hash|signature/i;
const ACCOUNT_KEY = /account[_-]?(number|no)|iban|nuban/i;
const SECRET_VALUE = [
  /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/, // a JWT anywhere in the text
  /\bBearer\s+\S{8,}/i,
  /\$argon2[\w$=+/,-]+/,
  /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])/, // a long opaque token
];
export const REDACTED = '[redacted]';
const MAX_DEPTH = 6;
const MAX_STRING = 500;

/** Shows the last four digits only: enough to recognise an account, not enough to use it. */
export const maskAccount = (v: string): string => {
  const d = v.replace(/\D/g, '');
  return d.length > 4 ? '••••' + d.slice(-4) : REDACTED;
};

export function redact(value: unknown, key = '', depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (SECRET_KEY.test(key)) return REDACTED;
  if (typeof value === 'string') {
    if (ACCOUNT_KEY.test(key)) return maskAccount(value);
    if (SECRET_VALUE.some((re) => re.test(value))) return REDACTED;
    return value.length > MAX_STRING ? value.slice(0, MAX_STRING) + '…' : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return '[too deep]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, key, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        redact(v, k, depth + 1),
      ]),
    );
  }
  return String(value);
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Only the fields that changed, as {field: {from, to}}, with secrets already removed. Empty when nothing changed. */
export function diffChanges(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const b = before ?? {};
  const a = after ?? {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (!same(b[k] ?? null, a[k] ?? null))
      out[k] = { from: redact(b[k] ?? null, k), to: redact(a[k] ?? null, k) };
  }
  return out;
}
