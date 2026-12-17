import { timingSafeEqual } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import {
  registrations,
  emailChanges,
  passwordResets,
} from '../database/schema.js';
import { hashToken } from './tokens.js';
import { normalizeCode } from './codes.js';

const MAX_FAILED_ATTEMPTS = 5;
export const CODE_LIFETIME_MS = 30 * 60_000;
export function challenge(code: string) {
  return {
    codeHash: hashToken(code),
    expiresAt: sql`now() + make_interval(secs => ${CODE_LIFETIME_MS / 1000})`,
    failedAttempts: 0,
  };
}

// Caller returns a failure result (rather than throwing) to commit wrong attempts.
export async function consume(
  tx: Transaction,
  table: typeof registrations | typeof emailChanges | typeof passwordResets,
  where: SQL,
  input: string,
) {
  const [row] = await tx
    .select({
      hash: table.codeHash,
      attempts: table.failedAttempts,
      expired: sql<boolean>`${table.expiresAt} <= clock_timestamp()`,
    })
    .from(table)
    .where(where)
    .for('update');
  if (!row || row.expired) return false;
  const matches = timingSafeEqual(
    Buffer.from(row.hash),
    Buffer.from(hashToken(normalizeCode(input))),
  );
  if (matches || row.attempts + 1 >= MAX_FAILED_ATTEMPTS)
    await tx.delete(table).where(where);
  else
    await tx
      .update(table)
      .set({ failedAttempts: row.attempts + 1 })
      .where(where);
  return matches;
}
