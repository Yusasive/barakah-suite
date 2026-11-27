import { z } from 'zod';

const base = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_APP_URL: z.string().url(),
  /** Max Postgres connections in the app pool (defaults to 25 so concurrent dashboard/report requests never queue). */
  DB_POOL_MAX: z.coerce.number().int().min(5).max(100).default(25),
  /** The platform (admin console) realm's connection. The staff sign-in is on only when this AND PLATFORM_JWT_SECRET are set; otherwise the admin routes answer 404. */
  DATABASE_PLATFORM_URL: z.string().url().optional(),
  /** Signs platform access tokens. A different key from JWT_SECRET, so a tenant token can never pass as a staff token. */
  PLATFORM_JWT_SECRET: z.string().min(32).optional(),
  /** The admin console's address: the only browser origin allowed to use the staff cookie endpoints. */
  ADMIN_BASE_URL: z.string().url().default('http://localhost:3003'),
  /** The background worker's own connection (a role that sees only the outbox and e-mail queues). Without it, jobs do not run. */
  DATABASE_WORKER_URL: z.string().url().optional(),
  /** True only in the worker process (src/worker.ts). The API process never polls the queues. */
  JOBS_ENABLED: z.enum(['true', 'false']).default('false'),
  /** Shared secret for POST /internal/jobs/run, the wake-up call an outside scheduler makes (free hosting without a worker). Unset: the route is off. */
  CRON_SECRET: z.string().min(32).optional(),
  /** Where request counters live. Without it the limiter is off (development only). */
  REDIS_URL: z.string().url().optional(),
  /** The payment provider. 'fake' is for development and tests only and is refused in production. */
  PAYMENT_PROVIDER: z.enum(['paystack', 'fake']).default('fake'),
  PAYSTACK_SECRET_KEY: z.string().min(8).optional(),
  PAYSTACK_BASE_URL: z.string().url().default('https://api.paystack.co'),
  DEFAULT_TRIAL_PLAN: z.string().default('growth-standard'),
  TRIAL_DAYS: z.coerce.number().int().min(0).max(90).default(14),
  DEFAULT_GRACE_DAYS: z.coerce.number().int().min(0).max(60).default(7),
  RATE_LIMIT_ENABLED: z.enum(['true', 'false']).default('true'),
  /** Multiplies every limit. Below 1 is stricter (tests), above 1 more relaxed. */
  RATE_LIMIT_SCALE: z.coerce.number().positive().default(1),
  /** Namespaces the counters, so environments sharing one Redis never share limits. */
  RATE_LIMIT_PREFIX: z.string().default('rl:'),
  /** How many reverse proxies sit in front (a load balancer is 1). Only then is X-Forwarded-For believed. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Signs access tokens. At least 32 characters. Rotate by deploying a new value (sessions refresh transparently). */
  JWT_SECRET: z.string().min(32),
  /** 32 bytes, base64. Encrypts two-factor secrets at rest. */
  TOTP_ENC_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
  /** Where the web app lives. Used for e-mail links and as the only allowed browser origin for cookie endpoints. */
  COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  APP_BASE_URL: z.string().url().default('http://localhost:3001'),
  /** Sign in with Google. On only when both the client id and secret are set; otherwise the Google routes answer 404 and the buttons stay hidden. */
  GOOGLE_CLIENT_ID: z.string().min(10).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(10).optional(),
  /** This API's public address. Google sends people back to `${API_BASE_URL}/auth/google/callback`, which must be registered with Google. */
  API_BASE_URL: z.string().url().default('http://localhost:3000'),
  /** How e-mail leaves: only written to the log (development), or also appended to a file the end-to-end tests read. Never the file in production. */
  /** The public marketing site. Its pages may send contact and demo requests to the API from the browser. */
  SITE_BASE_URL: z.string().url().default('http://localhost:3002'),
  EMAIL_TRANSPORT: z.enum(['log', 'file', 'ses', 'resend', 'zeptomail']).default('log'),
  /** The ZeptoMail Mail Agent's Send Mail Token. Required for zeptomail. */
  ZEPTOMAIL_API_KEY: z.string().min(8).optional(),
  /** The ZeptoMail address for the account's data centre: api.zeptomail.com, .eu, .in, .com.au, .jp, .sa or .ca (path /v1.1/email). */
  ZEPTOMAIL_API_URL: z.string().url().default('https://api.zeptomail.com/v1.1/email'),
  /** The Resend API key. Required for resend. */
  RESEND_API_KEY: z.string().min(8).optional(),
  /** The verified sender, for example "Barakah Suite <no-reply@barakahsuite.com>". Required for ses. */
  EMAIL_FROM: z.string().min(5).optional(),
  AWS_REGION: z.string().default('af-south-1'),
  EMAIL_FILE: z.string().optional(),
  /** Where attachment blobs are stored: 'db' (Postgres BYTEA, default for dev) or 's3' (AWS S3 / Cloudflare R2 / MinIO). */
  ATTACHMENT_STORAGE: z.enum(['db', 's3']).default('db'),
  S3_BUCKET: z.string().min(2).optional(),
  /** Optional custom S3-compatible endpoint (e.g. Cloudflare R2 or MinIO). Omit for standard AWS S3. */
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().min(4).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(8).optional(),
  /** Malware scanner for uploaded attachments (DOC-002): 'none', 'eicar' (test/dev EICAR detector), or 'clamav' (ClamAV TCP daemon). */
  MALWARE_SCANNER: z.enum(['none', 'eicar', 'clamav']).default('none'),
  CLAMAV_HOST: z.string().default('127.0.0.1'),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
});

const schema = base.superRefine((v, ctx) => {
  if (v.PLATFORM_JWT_SECRET && v.PLATFORM_JWT_SECRET === v.JWT_SECRET)
    ctx.addIssue({
      code: 'custom',
      path: ['PLATFORM_JWT_SECRET'],
      message: 'must differ from JWT_SECRET: the two realms never share a key',
    });
  if (Boolean(v.GOOGLE_CLIENT_ID) !== Boolean(v.GOOGLE_CLIENT_SECRET))
    ctx.addIssue({
      code: 'custom',
      path: ['GOOGLE_CLIENT_SECRET'],
      message: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together',
    });
  if (v.EMAIL_TRANSPORT === 'file' && v.NODE_ENV === 'production')
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_TRANSPORT'],
      message:
        'the file e-mail transport writes secret links to disk and is not allowed in production',
    });
  if (v.EMAIL_TRANSPORT === 'file' && !v.EMAIL_FILE)
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_FILE'],
      message: 'required when EMAIL_TRANSPORT=file',
    });
  if (v.EMAIL_TRANSPORT === 'resend' && !v.RESEND_API_KEY)
    ctx.addIssue({
      code: 'custom',
      path: ['RESEND_API_KEY'],
      message: 'required when EMAIL_TRANSPORT=resend',
    });
  if (v.EMAIL_TRANSPORT === 'zeptomail' && !v.ZEPTOMAIL_API_KEY)
    ctx.addIssue({
      code: 'custom',
      path: ['ZEPTOMAIL_API_KEY'],
      message: 'required when EMAIL_TRANSPORT=zeptomail',
    });
  if (
    (v.EMAIL_TRANSPORT === 'ses' ||
      v.EMAIL_TRANSPORT === 'resend' ||
      v.EMAIL_TRANSPORT === 'zeptomail') &&
    !v.EMAIL_FROM
  )
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_FROM'],
      message: 'required when EMAIL_TRANSPORT=ses, resend or zeptomail',
    });
  if (v.NODE_ENV === 'production' && v.EMAIL_TRANSPORT === 'log')
    ctx.addIssue({
      code: 'custom',
      path: ['EMAIL_TRANSPORT'],
      message:
        'the log transport delivers nothing, so sign-up and reset e-mails would never arrive. Use ses, resend or zeptomail',
    });
  if (v.NODE_ENV === 'production' && v.PAYMENT_PROVIDER === 'fake')
    ctx.addIssue({
      code: 'custom',
      path: ['PAYMENT_PROVIDER'],
      message: 'the fake payment provider is not allowed in production',
    });
  if (v.PAYMENT_PROVIDER === 'paystack' && !v.PAYSTACK_SECRET_KEY)
    ctx.addIssue({
      code: 'custom',
      path: ['PAYSTACK_SECRET_KEY'],
      message: 'required when PAYMENT_PROVIDER=paystack',
    });
  if (v.ATTACHMENT_STORAGE === 's3') {
    for (const key of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
      if (!v[key])
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'required when ATTACHMENT_STORAGE=s3',
        });
    }
  }
});

export type Env = z.infer<typeof schema>;

/** Parses and validates the environment once at start-up. Fails fast with a readable message. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // Hosting dashboards often leave an unfilled optional setting as an empty string. For these, empty means "not set", not "invalid".
  const env = { ...source };
  for (const k of [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'API_BASE_URL',
    'ZEPTOMAIL_API_URL',
    'S3_BUCKET',
    'S3_ENDPOINT',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
  ])
    if (env[k] === '') delete env[k];
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
