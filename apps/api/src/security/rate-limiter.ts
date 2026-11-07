import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Redis } from 'ioredis';
import { type Env, ENV } from '../config/env.js';
import { Logger } from '../logger/logger.js';

export interface Hit {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window resets. */
  resetSeconds: number;
}

// One round trip, atomic: count the request, and start the window on the first one. Two clients can never both read "9".
const LUA = `
local c = redis.call('INCR', KEYS[1])
if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {c, ttl}`;

/**
 * Counts requests per key in fixed windows (TRD 5.7). If the store is unreachable it lets requests through and says so in
 * the log: an outage of the limiter must not become an outage of the product. Account lockout in the database still
 * protects passwords while it is down.
 */
@Injectable()
export class RateLimiter implements OnModuleInit, OnModuleDestroy {
  private readonly redis?: Redis;
  private readonly prefix: string;
  private warnedAt = 0;

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(Logger) private readonly log: Logger,
  ) {
    this.prefix = env.RATE_LIMIT_PREFIX;
    if (env.REDIS_URL) {
      this.redis = new Redis(env.REDIS_URL, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        lazyConnect: false,
        retryStrategy: (n) => Math.min(n * 200, 2000),
      });
      this.redis.on('error', () => undefined); // reported when a request needs it, not on every reconnect attempt
    }
  }

  /** Resolves once the store is connected (or after two seconds), so the first requests after a start are counted too. */
  async ready(): Promise<void> {
    const r = this.redis;
    if (!r || r.status === 'ready') return;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(t);
        r.off('ready', done);
        resolve();
      };
      const t = setTimeout(done, 2000);
      r.once('ready', done);
    });
  }

  async onModuleInit(): Promise<void> {
    await this.ready();
  }

  get enabled(): boolean {
    return this.env.RATE_LIMIT_ENABLED === 'true' && !!this.redis;
  }

  /** limit is scaled by RATE_LIMIT_SCALE, so tests can use tiny limits and a busy environment can relax them. */
  scaled(limit: number): number {
    return Math.max(1, Math.floor(limit * this.env.RATE_LIMIT_SCALE));
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<Hit> {
    const max = this.scaled(limit);
    if (!this.enabled)
      return { allowed: true, limit: max, remaining: max, resetSeconds: windowSeconds };
    try {
      const [count, ttl] = (await this.redis!.eval(
        LUA,
        1,
        `${this.prefix}${key}`,
        String(windowSeconds),
      )) as [number, number];
      return {
        allowed: count <= max,
        limit: max,
        remaining: Math.max(0, max - count),
        resetSeconds: Math.max(1, ttl),
      };
    } catch (err) {
      if (Date.now() - this.warnedAt > 30_000) {
        this.warnedAt = Date.now();
        this.log.error({ err }, 'rate limiter store unreachable: letting requests through');
      }
      return { allowed: true, limit: max, remaining: max, resetSeconds: windowSeconds };
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis?.quit().catch(() => undefined);
  }
}
