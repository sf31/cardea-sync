import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, sql } from 'drizzle-orm';
import { DATABASE, type Database } from '../database/database.module.js';
import { activeToken, DELETED_ACCOUNT_RETENTION } from './transactions.js';
import {
  accounts,
  deletedAccountTokens,
  deviceTokens,
} from '../database/schema.js';
import { hashToken } from './tokens.js';

/** The signed-in device behind a request or connection. */
export interface DeviceSession {
  accountId: string;
  tokenHash: string;
}

export type TokenCheck =
  | { status: 'valid'; session: DeviceSession }
  | { status: 'account_deleted' }
  | { status: 'unknown' };

/** Checks device tokens for HTTP requests and live connections alike. */
@Injectable()
export class TokenVerifier {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Reads the token from an `Authorization: Bearer <token>` header. */
  async verifyHeader(header: string | undefined): Promise<TokenCheck> {
    const match = /^Bearer (\S+)$/.exec(header ?? '');
    return match ? this.verify(match[1]) : { status: 'unknown' };
  }

  async verify(token: string): Promise<TokenCheck> {
    const tokenHash = hashToken(token);

    const [device] = await this.db
      .select({
        accountId: deviceTokens.accountId,
        last: deviceTokens.lastActiveAt,
      })
      .from(deviceTokens)
      .where(and(eq(deviceTokens.tokenHash, tokenHash), activeToken));
    if (device) {
      if (Date.now() - device.last.getTime() >= 86400000) {
        await this.db
          .update(deviceTokens)
          .set({ lastActiveAt: sql`now()` })
          .where(
            and(
              eq(deviceTokens.tokenHash, tokenHash),
              sql`last_active_at < now() - interval '1 day'`,
            ),
          );
      }
      await this.db
        .update(accounts)
        .set({ lastActiveAt: sql`now()`, warnedAt: null })
        .where(
          and(
            eq(accounts.id, device.accountId),
            sql`(last_active_at < now() - interval '1 day' or warned_at is not null)`,
          ),
        );

      return {
        status: 'valid',
        session: { accountId: device.accountId, tokenHash },
      };
    }

    const [deleted] = await this.db
      .select({ tokenHash: deletedAccountTokens.tokenHash })
      .from(deletedAccountTokens)
      .where(
        and(
          eq(deletedAccountTokens.tokenHash, tokenHash),
          gt(
            deletedAccountTokens.deletedAt,
            sql`now() - ${DELETED_ACCOUNT_RETENTION}`,
          ),
        ),
      );
    return deleted ? { status: 'account_deleted' } : { status: 'unknown' };
  }
}
