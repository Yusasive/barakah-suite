import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_APP_URL: z.string().url(),
  /** The background worker's own connection (a role that sees only the outbox and e-mail queues). Without it, jobs do not run. */
  DATABASE_WORKER_URL: z.string().url().optional(),
  /** True only in the worker process (src/worker.ts). The API process never polls the queues. */
  JOBS_ENABLED: z.enum(['true', 'false']).default('false'),
  /** Signs access tokens. At least 32 characters. Rotate by deploying a new value (sessions refresh transparently). */
  JWT_SECRET: z.string().min(32),
  /** 32 bytes, base64. Encrypts two-factor secrets at rest. */
  TOTP_ENC_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
  /** Where the web app lives. Used for e-mail links and as the only allowed browser origin for cookie endpoints. */
  APP_BASE_URL: z.string().url().default('http://localhost:3001'),
});

export type Env = z.infer<typeof schema>;

/** Parses and validates the environment once at start-up. Fails fast with a readable message. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
