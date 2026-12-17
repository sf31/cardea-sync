import type { ConfigService } from '@nestjs/config';
import { ApiError } from '../common/api-error.js';
import type { Env } from '../config/env.js';
import { hashPassword, Passwords, verifyPassword } from './password.js';

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash).toMatch(/^scrypt\$131072\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('wrong horse battery', hash)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same password')).not.toBe(
      await hashPassword('same password'),
    );
  });

  it('rejects a malformed stored hash', async () => {
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
  });
});

describe('Passwords slots', () => {
  const passwords = (limit: number) =>
    new Passwords({ get: () => limit } as unknown as ConfigService<Env, true>);

  /** A slot holder that finishes when `release` is called. */
  function hold(p: Passwords, log: string[], name: string) {
    let release!: () => void;
    const done = new Promise<void>((resolve) => (release = resolve));
    const result = p.slot(async () => {
      log.push(name);
      await done;
    });
    return { release, result };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs waiting work in arrival order as slots free up', async () => {
    const p = passwords(1);
    const log: string[] = [];
    const a = hold(p, log, 'a');
    const b = hold(p, log, 'b');
    const c = hold(p, log, 'c');
    await Promise.resolve();
    expect(log).toEqual(['a']);
    a.release();
    await a.result;
    await vi.waitFor(() => expect(log).toEqual(['a', 'b']));
    b.release();
    c.release();
    await Promise.all([b.result, c.result]);
    expect(log).toEqual(['a', 'b', 'c']);
  });

  it('answers 503 when the queue is full', async () => {
    const p = passwords(1);
    const log: string[] = [];
    const holders = Array.from({ length: 11 }, (_, i) => hold(p, log, `${i}`));
    const extra = p.slot(async () => undefined);
    await expect(extra).rejects.toBeInstanceOf(ApiError);
    await expect(extra).rejects.toMatchObject({
      code: 'service_unavailable',
      retryAfter: 1,
    });
    holders.forEach((h) => h.release());
    await Promise.all(holders.map((h) => h.result));
  });

  it('answers 503 after waiting 10 seconds, and frees the queue place', async () => {
    vi.useFakeTimers();
    const p = passwords(1);
    const log: string[] = [];
    const holder = hold(p, log, 'holder');
    const waiter = p.slot(async () => undefined);
    const outcome = expect(waiter).rejects.toMatchObject({
      code: 'service_unavailable',
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await outcome;
    holder.release();
    await holder.result;
    await expect(p.slot(async () => 'next')).resolves.toBe('next');
  });
});
