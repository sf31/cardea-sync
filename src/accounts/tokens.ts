import { createHash, randomBytes } from 'node:crypto';
import { and, eq, count } from 'drizzle-orm';
import { ApiError } from '../common/api-error.js';
import { activeToken } from './transactions.js';
import type { Transaction } from '../database/database.module.js';
import { deviceTokens } from '../database/schema.js';

/** A new device token: 32 random bytes, base64url. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * The stored form of a token or code. A fast hash is enough because tokens
 * and codes are random, unlike passwords.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Signs a device in: stores a new token's hash and returns the token. */
export async function issueToken(
  tx: Transaction,
  accountId: string,
  name: string,
  limit: number,
) {
  const [row] = await tx
    .select({ n: count() })
    .from(deviceTokens)
    .where(and(eq(deviceTokens.accountId, accountId), activeToken));
  if (row.n >= limit)
    throw new ApiError(
      409,
      'device_limit_reached',
      'Disconnect another device first.',
    );
  const token = generateToken();
  const [device] = await tx
    .insert(deviceTokens)
    .values({ accountId, name, tokenHash: hashToken(token) })
    .returning({ deviceId: deviceTokens.id });
  return { token, ...device };
}
