import type { ThrottlerModuleOptions } from '@nestjs/throttler';
import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { Env } from '../config/env.js';
import { ApiError } from '../common/api-error.js';
import { hashToken } from './tokens.js';

/**
 * One shared budget per client IP across every rate-limited endpoint
 * (docs/api-v1.md, section 11), instead of the default budget per route.
 */
export function rateLimitOptions(perMinute: number): ThrottlerModuleOptions {
  return {
    // The default name keeps the contract's plain `Retry-After` header;
    // other names add a suffix to it.
    throttlers: [{ name: 'default', ttl: 60_000, limit: perMinute }],
    generateKey: (_context, tracker, name) => `${name}:${tracker}`,
  };
}

@Injectable()
export class Budgets {
  constructor(
    @Inject(ThrottlerStorage) private readonly store: ThrottlerStorage,
    private readonly config: ConfigService<Env, true>,
  ) {}
  async take(
    key:
      | 'REGISTRATION_RATE_LIMIT'
      | 'EDIT_RATE_LIMIT'
      | 'STATE_RATE_LIMIT'
      | 'MAIL_RATE_LIMIT'
      | 'MAIL_COOLDOWN_SECONDS',
    subject: string,
  ) {
    const value = this.config.get(key, { infer: true });
    const cooldown = key === 'MAIL_COOLDOWN_SECONDS';
    const ttl = cooldown
      ? value * 1000
      : key === 'MAIL_RATE_LIMIT' || key === 'REGISTRATION_RATE_LIMIT'
        ? 3600000
        : 60000;
    const record = await this.store.increment(
      key + ':' + hashToken(subject),
      ttl,
      cooldown ? 1 : value,
      ttl,
      key,
    );
    if (record.isBlocked)
      throw new ApiError(
        429,
        'rate_limited',
        'Too many requests. Try again later.',
        undefined,
        Math.max(1, record.timeToBlockExpire),
      );
  }
  async email(email: string) {
    await this.take('MAIL_COOLDOWN_SECONDS', email);
    await this.take('MAIL_RATE_LIMIT', email);
  }
}
