import { and, eq, gt, sql, ne, lt } from 'drizzle-orm';
import type { Transaction } from '../database/database.module.js';
import {
  accounts,
  deviceTokens,
  deviceLinks,
  deletedAccountTokens,
} from '../database/schema.js';
import { accountDeleted, unauthenticated } from '../common/api-error.js';
import type { DeviceSession } from './token-verifier.js';

export const DELETED_ACCOUNT_RETENTION = sql`interval '180 days'`;
export const activeToken = gt(
  deviceTokens.lastActiveAt,
  sql`now() - interval '12 months'`,
);

// Lock the household first in every account mutation. Recheck the session
// after waiting, since logout or recovery may have committed in the meantime.
export async function lockAccount(tx: Transaction, accountId: string) {
  const [account] = await tx
    .select()
    .from(accounts)
    .where(eq(accounts.id, accountId))
    .for('update');
  return account;
}
export async function lockSession(tx: Transaction, session: DeviceSession) {
  const account = await lockAccount(tx, session.accountId);
  if (!account) throw accountDeleted();
  const [device] = await tx
    .select({ id: deviceTokens.id })
    .from(deviceTokens)
    .where(
      and(
        eq(deviceTokens.accountId, session.accountId),
        eq(deviceTokens.tokenHash, session.tokenHash),
        activeToken,
      ),
    );
  if (!device) throw unauthenticated();
  return account;
}

export async function revoke(tx: Transaction, id: string, keep?: string) {
  await tx.delete(deviceLinks).where(eq(deviceLinks.accountId, id));
  return tx
    .delete(deviceTokens)
    .where(
      and(
        eq(deviceTokens.accountId, id),
        keep ? ne(deviceTokens.tokenHash, keep) : undefined,
      ),
    )
    .returning({ hash: deviceTokens.tokenHash });
}

export async function eraseAccount(tx: Transaction, id: string) {
  await tx.insert(deletedAccountTokens).select(
    tx
      .select({
        tokenHash: deviceTokens.tokenHash,
        deletedAt: sql`now()`.as('deleted_at'),
      })
      .from(deviceTokens)
      .where(and(eq(deviceTokens.accountId, id), activeToken)),
  );
  await tx.delete(accounts).where(eq(accounts.id, id));
  await tx
    .delete(deletedAccountTokens)
    .where(
      lt(
        deletedAccountTokens.deletedAt,
        sql`now()-${DELETED_ACCOUNT_RETENTION}`,
      ),
    );
}
