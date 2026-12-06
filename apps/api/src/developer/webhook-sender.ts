import { createHmac } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

/** Addresses a webhook may never reach: this machine, private networks, cloud metadata and the like. */
const BLOCKED = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  BLOCKED.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  BLOCKED.addSubnet(net, bits, 'ipv6');

export function isBlockedAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) return BLOCKED.check(address, 'ipv4');
  if (v === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return BLOCKED.check(mapped[1]!, 'ipv4');
    return BLOCKED.check(address, 'ipv6');
  }
  return true;
}

/** Why a URL cannot receive webhooks, or null when it can. Addresses are checked again on every delivery. */
export function urlProblem(raw: string, allowPrivate: boolean): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return 'Enter a full web address, starting with https://';
  }
  if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:'))
    return 'The address must start with https://';
  if (u.username || u.password) return 'The address cannot contain a user name or password';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (
    !allowPrivate &&
    (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal'))
  )
    return 'The address must be reachable on the public internet';
  if (!allowPrivate && isIP(host) && isBlockedAddress(host))
    return 'The address must be reachable on the public internet';
  return null;
}

export const signature = (secret: string, timestamp: number, body: string) =>
  `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;

export interface SendResult {
  ok: boolean;
  status: number | null;
  error: string | null;
}

/**
 * POSTs one signed delivery. The address is resolved here and refused if it points inside a private network, and
 * the connection goes to exactly the address checked, so DNS cannot be switched in between. Redirects are not
 * followed; anything but a 2xx answer within 10 seconds counts as a failure.
 */
export function send(
  url: string,
  body: string,
  headers: Record<string, string>,
  opts: { allowPrivate: boolean; timeoutMs?: number },
): Promise<SendResult> {
  return new Promise((resolve) => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return resolve({ ok: false, status: null, error: 'Invalid address' });
    }
    const problem = urlProblem(url, opts.allowPrivate);
    if (problem) return resolve({ ok: false, status: null, error: problem });
    const lookup = (
      hostname: string,
      options: object,
      cb: (err: Error | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      dnsLookup(hostname, { all: true }, (err, addresses) => {
        if (err) return cb(err, '', 4);
        const list = addresses as LookupAddress[];
        const bad = !opts.allowPrivate && list.some((a) => isBlockedAddress(a.address));
        if (!list.length || bad)
          return cb(new Error('The address points to a private network'), '', 4);
        if ((options as { all?: boolean }).all) return cb(null, list);
        cb(null, list[0]!.address, list[0]!.family);
      });
    };
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(
      u,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body).toString(),
          'user-agent': 'Barakah-Webhooks/1',
          ...headers,
        },
        lookup: lookup as never,
        timeout: opts.timeoutMs ?? 10_000,
      },
      (res) => {
        res.resume(); // the answer's body is not needed
        const status = res.statusCode ?? 0;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          error: status >= 200 && status < 300 ? null : `The endpoint answered ${status}`,
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('No answer within 10 seconds')));
    req.on('error', (e) => resolve({ ok: false, status: null, error: e.message.slice(0, 200) }));
    req.end(body);
  });
}
