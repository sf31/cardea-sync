import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { ApiError } from '../common/api-error.js';
import {
  randomBytes,
  scrypt,
  type ScryptOptions,
  timingSafeEqual,
} from 'node:crypto';

// OWASP-recommended scrypt settings: N=2^17, r=8, p=1 (about 128 MB).
// Each hash records its settings, so they can be raised later without
// breaking existing passwords.
const DEFAULTS = { N: 2 ** 17, r: 8, p: 1 };
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;

function derive(
  password: string,
  salt: Buffer,
  params: { N: number; r: number; p: number },
): Promise<Buffer> {
  const options: ScryptOptions = {
    ...params,
    // scrypt needs 128 * N * r bytes; leave headroom above that.
    maxmem: 256 * params.N * params.r,
  };
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** Returns `scrypt$N$r$p$salt$hash`, with salt and hash in base64url. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, DEFAULTS);
  const { N, r, p } = DEFAULTS;
  return [
    'scrypt',
    N,
    r,
    p,
    salt.toString('base64url'),
    key.toString('base64url'),
  ].join('$');
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !hash) {
    return false;
  }
  const expected = Buffer.from(hash, 'base64url');
  const key = await derive(password, Buffer.from(salt, 'base64url'), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Requests that may wait per hashing slot before the server answers 503. */
const QUEUE_PER_SLOT = 10;
/** Longest wait for a hashing slot before the server answers 503. */
const MAX_WAIT_MS = 10_000;

const busy = () =>
  new ApiError(503, 'service_unavailable', 'Server busy.', undefined, 1);

/** Password operations available while holding a hashing slot. */
export interface Hasher {
  hash(password: string): Promise<string>;
  /** Compares against `stored`, or a dummy hash so unknown users take as long. */
  matches(password: string, stored?: string): Promise<boolean>;
}

/**
 * Bounds concurrent scrypt work (about 128 MiB each) to HASH_CONCURRENCY.
 * Extra requests wait in order, up to a bounded queue and wait time.
 */
@Injectable()
export class Passwords {
  private active = 0;
  private readonly waiting: (() => void)[] = [];
  private dummy?: Promise<string>;
  private readonly hasher: Hasher = {
    hash: (password) => hashPassword(password),
    matches: async (password, stored) => {
      const hash =
        stored ??
        (await (this.dummy ??= hashPassword(randomBytes(32).toString('hex'))));
      return (await verifyPassword(password, hash)) && !!stored;
    },
  };

  constructor(private readonly config: ConfigService<Env, true>) {}

  /**
   * Runs `work` while holding one hashing slot. Take the slot before opening
   * a database transaction that hashes, so waiting never holds locks.
   */
  async slot<T>(work: (hasher: Hasher) => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await work(this.hasher);
    } finally {
      this.release();
    }
  }

  hash(password: string) {
    return this.slot((h) => h.hash(password));
  }

  matches(password: string, stored?: string) {
    return this.slot((h) => h.matches(password, stored));
  }

  private async acquire(): Promise<void> {
    const limit = this.config.get('HASH_CONCURRENCY', { infer: true });
    if (this.active < limit && this.waiting.length === 0) {
      this.active++;
      return;
    }
    if (this.waiting.length >= limit * QUEUE_PER_SLOT) throw busy();
    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(grant), 1);
        reject(busy());
      }, MAX_WAIT_MS);
      timer.unref();
      this.waiting.push(grant);
    });
  }

  /** Hands the slot straight to the next waiter, if any. */
  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active--;
  }
}
