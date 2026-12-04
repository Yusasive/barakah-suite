export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000').replace(
  /\/$/,
  '',
);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let inflight: Promise<Session | null> | null = null;

export interface Staff {
  id: string;
  email: string;
  name: string;
  role: string;
}
export interface Session {
  accessToken: string;
  expiresIn: number;
  staff: Staff;
}

async function fail(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {}
  return new ApiError(
    res.status,
    typeof body.code === 'string' ? body.code : `HTTP_${res.status}`,
    typeof body.detail === 'string'
      ? body.detail
      : res.status >= 500
        ? 'Something went wrong on our side. Please try again'
        : 'The request could not be completed',
  );
}

export const setAccessToken = (t: string | null) => {
  accessToken = t;
};

export function renew(): Promise<Session | null> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch(`${API_URL}/admin/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const s = (await res.json()) as Session;
      accessToken = s.accessToken;
      return s;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export async function post<T>(path: string, body: unknown, withCookie = false): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    credentials: withCookie ? 'include' : 'omit',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) throw await fail(res);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const qs = (q: Record<string, string | number | undefined>): string => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v));
  const t = p.toString();
  return t ? `?${t}` : '';
};

export async function get<T>(path: string): Promise<T> {
  const call = () =>
    fetch(`${API_URL}${path}`, {
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
    });
  let res = await call();
  if (res.status === 401 && (await renew())) res = await call();
  if (!res.ok) throw await fail(res);
  return (await res.json()) as T;
}

export async function patch(path: string, body: unknown): Promise<void> {
  const call = () =>
    fetch(`${API_URL}${path}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
    });
  let res = await call();
  if (res.status === 401 && (await renew())) res = await call();
  if (!res.ok) throw await fail(res);
}

export async function act<T = void>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const call = () =>
    fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res = await call();
  if (res.status === 401 && (await renew())) res = await call();
  if (!res.ok) throw await fail(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function download(path: string, fallbackName: string): Promise<void> {
  const call = () =>
    fetch(`${API_URL}${path}`, {
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
    });
  let res = await call();
  if (res.status === 401 && (await renew())) res = await call();
  if (!res.ok) throw await fail(res);
  const name =
    /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  const href = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export async function fetchBlob(path: string): Promise<Blob> {
  const call = () =>
    fetch(`${API_URL}${path}`, {
      headers: accessToken ? { authorization: `Bearer ${accessToken}` } : {},
    });
  let res = await call();
  if (res.status === 401 && (await renew())) res = await call();
  if (!res.ok) throw await fail(res);
  return res.blob();
}
