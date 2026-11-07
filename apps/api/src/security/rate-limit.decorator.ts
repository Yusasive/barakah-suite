import { SetMetadata } from '@nestjs/common';

export interface RateLimitRule {
  /** Names the counter. Unique per route. */
  name: string;
  limit: number;
  windowSeconds: number;
  /** ip: the caller's address. email: the e-mail in the request body, so one account is limited whatever the address. */
  by: 'ip' | 'email';
}

export const RATE_LIMIT_KEY = 'rateLimitRules';
export const RateLimit = (...rules: RateLimitRule[]) => SetMetadata(RATE_LIMIT_KEY, rules);

/**
 * Limits that apply to everything. Per-address limits are generous on purpose: many people in Nigeria share one address
 * (mobile carrier gateways, office networks). The strict limits are per account and per sensitive action.
 */
export const DEFAULT_LIMITS = {
  ipPerMinute: 600,
  userPerMinute: 300,
  tenantPerMinute: 1500,
} as const;
