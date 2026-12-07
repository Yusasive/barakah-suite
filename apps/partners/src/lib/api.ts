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

export interface PartnerProfile {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  category: 'referral' | 'strategic' | 'channel';
  organizationName: string | null;
  locationState: string | null;
  locationCity: string | null;
  referralCode: string;
  partnerReferralCode: string | null;
  codeLocked: boolean;
  commissionBps: number;
  status: 'active' | 'suspended';
  onboardingStage:
    | 'applied'
    | 'kyc_review'
    | 'agreement_pending'
    | 'training_pending'
    | 'active'
    | 'rejected';
  lifecycleStatus:
    | 'active'
    | 'underperforming'
    | 'inactive_30d'
    | 'dormant_60d'
    | 'suspended'
    | 'terminated';
  tier: 'registered' | 'bronze' | 'silver' | 'gold' | 'platinum' | 'elite';
  isCertified: boolean;
  kycStatus: 'pending' | 'submitted' | 'approved' | 'correction_requested' | 'rejected';
  kycNotes: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  bankAccountName: string | null;
  bankVerified: boolean;
  agreementVersion: string | null;
  agreementSignedAt: string | null;
  trainingCompletedAt: string | null;
  activatedAt: string | null;
}

export interface PartnerSession {
  accessToken: string;
  expiresIn: number;
  partner: PartnerProfile;
}

let accessToken: string | null = null;
let inflight: Promise<PartnerSession | null> | null = null;

export const setAccessToken = (t: string | null) => {
  accessToken = t;
};

async function fail(res: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    // ignore non-json gateway errors
  }
  return new ApiError(
    res.status,
    typeof body.code === 'string' ? body.code : `HTTP_${res.status}`,
    typeof body.detail === 'string'
      ? body.detail
      : res.status >= 500
        ? 'Something went wrong on our side. Please try again.'
        : 'The request could not be completed.',
  );
}

export function renew(): Promise<PartnerSession | null> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await fetch(`${API_URL}/partner/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (res.ok) {
        const s = (await res.json()) as PartnerSession;
        accessToken = s.accessToken;
        return s;
      }
      accessToken = null;
      return null;
    } catch {
      return null;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export async function postPublic<T>(path: string, body: unknown, withCookie = true): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    credentials: withCookie ? 'include' : 'omit',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await fail(res);
  return (await res.json()) as T;
}

async function authed<T>(method: string, path: string, body?: unknown): Promise<T> {
  const run = () =>
    fetch(`${API_URL}${path}`, {
      method,
      credentials: 'include',
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  let res = await run();
  if (res.status === 401) {
    const renewed = await renew();
    if (renewed) res = await run();
  }
  if (!res.ok) throw await fail(res);
  return (await res.json()) as T;
}

export const get = <T>(path: string) => authed<T>('GET', path);
export const act = <T>(method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
  authed<T>(method, path, body);
