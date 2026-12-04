import { SetMetadata } from '@nestjs/common';

export interface RateLimitRule {
  name: string;
  limit: number;
  windowSeconds: number;

  by: 'ip' | 'email';
}

export const RATE_LIMIT_KEY = 'rateLimitRules';
export const RateLimit = (...rules: RateLimitRule[]) => SetMetadata(RATE_LIMIT_KEY, rules);

export const DEFAULT_LIMITS = {
  ipPerMinute: 600,
  userPerMinute: 300,
  tenantPerMinute: 1500,
} as const;
