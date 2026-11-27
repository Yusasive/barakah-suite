/**
 * The one way the web app talks to the API.
 * - The access token lives in memory only (never localStorage), so a script on the page cannot steal it for later.
 * - The refresh token is an HttpOnly cookie the browser sends to /auth only. Refreshing is single-flight: the API rotates the
 *   token on every use and treats reuse as theft, so two parts of the page must never refresh at the same moment.
 * - Failures arrive as problem+json and become an ApiError with a stable code, which screens turn into words.
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000').replace(
  /\/$/,
  '',
);

export interface FieldProblem {
  path: string;
  message: string;
  code: string;
}
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly errors: FieldProblem[] = [],
    readonly requestId?: string,
  ) {
    super(message);
  }
  /** The message for one field, if the API named it. */
  field(path: string): string | undefined {
    return this.errors.find((e) => e.path === path)?.message;
  }
}

let accessToken: string | null = null;
let activeBranchId: string | null = null;
const BRANCH_KEY = 'barakah.activeBranchId';
let onSessionLost: (() => void) | null = null;
let inflight: Promise<string | null> | null = null;
let lastRefresh: { at: number; token: string | null } | null = null;
let lastBootstrap: { me?: unknown; access?: unknown } | null = null;
/** True when the last attempt to renew the session failed because the network was down, not because the session ended. */
let refreshWasOffline = false;

export const getActiveBranchId = (): string | null => {
  if (activeBranchId !== null) return activeBranchId;
  if (typeof window !== 'undefined') {
    try {
      activeBranchId = window.localStorage.getItem(BRANCH_KEY) || null;
    } catch {
      activeBranchId = null;
    }
  }
  return activeBranchId;
};
export const setActiveBranchId = (id: string | null) => {
  activeBranchId = id || null;
  if (typeof window !== 'undefined') {
    try {
      if (activeBranchId) window.localStorage.setItem(BRANCH_KEY, activeBranchId);
      else window.localStorage.removeItem(BRANCH_KEY);
    } catch {
      /* storage blocked */
    }
  }
};

export const setAccessToken = (t: string | null) => {
  accessToken = t;
};
export const getAccessToken = () => accessToken;
export const consumeBootstrapSession = () => {
  const b = lastBootstrap;
  lastBootstrap = null;
  return b;
};
export const setSessionLostHandler = (fn: (() => void) | null) => {
  onSessionLost = fn;
};

async function toError(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    /* not JSON: a gateway or network page */
  }
  const detail =
    typeof body.detail === 'string'
      ? body.detail
      : typeof body.title === 'string'
        ? body.title
        : res.status >= 500
          ? 'Something went wrong on our side. Nothing was lost; please try again'
          : 'The request could not be completed';
  return new ApiError(
    res.status,
    typeof body.code === 'string' ? body.code : `HTTP_${res.status}`,
    detail,
    Array.isArray(body.errors) ? (body.errors as FieldProblem[]) : [],
    typeof body.requestId === 'string'
      ? body.requestId
      : (res.headers.get('x-request-id') ?? undefined),
  );
}

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request; a result under 3 seconds old is reused. */
export function refreshSession(opts?: { bootstrap?: boolean }): Promise<string | null> {
  if (inflight) return inflight;
  if (lastRefresh && Date.now() - lastRefresh.at < 3000) return Promise.resolve(lastRefresh.token);
  const endpoint = opts?.bootstrap
    ? `${API_URL}/auth/refresh?bootstrap=1`
    : `${API_URL}/auth/refresh`;
  inflight = (async () => {
    refreshWasOffline = false;
    try {
      // 409 "just renewed, retry": another tab renewed the session a moment ago and its new cookie is in the shared jar.
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        if (res.status === 409 && attempt < 3) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        if (!res.ok) {
          accessToken = null;
          lastBootstrap = null;
          lastRefresh = { at: Date.now(), token: null };
          return null;
        }
        const j = (await res.json()) as {
          accessToken: string;
          me?: unknown;
          access?: unknown;
        };
        accessToken = j.accessToken;
        lastBootstrap = j.me ? { me: j.me, access: j.access ?? null } : null;
        lastRefresh = { at: Date.now(), token: j.accessToken };
        return j.accessToken;
      }
      return null;
    } catch {
      refreshWasOffline = true; // offline: the session has not ended, so the caller must not sign the person out
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Sent as Idempotency-Key so a repeated tap or a retry cannot do the thing twice. */
  idempotencyKey?: string;
  /** Do not try to refresh on 401 (sign-in and the like). */
  anonymous?: boolean;
}

export function newIdempotencyKey(): string {
  return `web-${crypto.randomUUID()}`;
}

function url(path: string, query?: RequestOptions['query']): string {
  const u = new URL(`${API_URL}${path}`);
  for (const [k, v] of Object.entries(query ?? {}))
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  return u.toString();
}

async function send(path: string, o: RequestOptions, token: string | null): Promise<Response> {
  const headers: Record<string, string> = {};
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  if (token && !o.anonymous) headers.authorization = `Bearer ${token}`;
  const branchId = !o.anonymous ? getActiveBranchId() : null;
  if (branchId) headers['x-branch-id'] = branchId;
  if (o.idempotencyKey) headers['idempotency-key'] = o.idempotencyKey;
  return fetch(url(path, o.query), {
    method: o.method ?? 'GET',
    credentials: 'include',
    headers,
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
}

/**
 * A 401 can mean two different things. "UNAUTHENTICATED": the access token is missing or expired, so renew it. Anything else
 * (a wrong password, a wrong two-step code) is an ordinary refusal that must be shown to the person, never a reason to sign them out.
 */
async function isSessionProblem(res: Response): Promise<boolean> {
  try {
    const body = (await res.clone().json()) as { code?: string };
    return body.code === 'UNAUTHENTICATED';
  } catch {
    return true; // a 401 with no readable body comes from a gateway, not from a business rule
  }
}

async function execute(path: string, o: RequestOptions): Promise<Response> {
  let res = await send(path, o, accessToken);
  if (res.status === 401 && !o.anonymous && (await isSessionProblem(res))) {
    const fresh = await refreshSession();
    // The connection dropped while renewing: that is a network problem to report, not the end of the session.
    if (!fresh && refreshWasOffline) throw new TypeError('offline');
    if (fresh) res = await send(path, o, fresh);
    if (res.status === 401 && (await isSessionProblem(res))) {
      accessToken = null;
      onSessionLost?.();
    }
  }
  if (!res.ok) throw await toError(res);
  return res;
}

export async function api<T = unknown>(path: string, o: RequestOptions = {}): Promise<T> {
  const res = await execute(path, o);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** A file from the API (a PDF or spreadsheet), with the authorisation header a plain link cannot carry. */
export async function apiFile(
  path: string,
  o: RequestOptions = {},
): Promise<{ blob: Blob; fileName: string }> {
  const res = await execute(path, o);
  const cd = res.headers.get('content-disposition') ?? '';
  const m = /filename="([^"]+)"/.exec(cd);
  return { blob: await res.blob(), fileName: m?.[1] ?? 'download' };
}

/** Saves a downloaded file through the browser. */
export function saveFile(blob: Blob, fileName: string) {
  const a = document.createElement('a');
  const href = URL.createObjectURL(blob);
  a.href = href;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/** Test seam: forget module state between tests. */
export function __resetForTests() {
  accessToken = null;
  activeBranchId = null;
  inflight = null;
  lastRefresh = null;
  lastBootstrap = null;
  onSessionLost = null;
}

/** True when a request failed because the device could not reach the server at all (no signal, no route), as opposed to the server answering no. */
export const isNetworkFailure = (e: unknown): boolean => e instanceof TypeError;
