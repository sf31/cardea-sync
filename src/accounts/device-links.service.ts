import { AccountsService } from './accounts.service.js';
import { lockAccount } from './transactions.js';
import type { DeviceSession } from './token-verifier.js';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { ApiError } from '../common/api-error.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { accounts, deviceLinks } from '../database/schema.js';
import { generateCode, normalizeCode } from './codes.js';
import { hashToken, issueToken } from './tokens.js';

const LINK_LIFETIME = sql`interval '15 minutes'`;

export interface DeviceLink {
  code: string;
  expiresAt: number;
}

@Injectable()
export class DeviceLinksService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly accounts: AccountsService,
  ) {}

  /** Creates a single-use code that signs a new device in to the account. */
  async create(session: DeviceSession, password: string): Promise<DeviceLink> {
    return this.accounts.authorized(
      session,
      password,
      async (tx, { id: accountId }) => {
        const code = generateCode();
        const [link] = await tx
          .insert(deviceLinks)
          .values({
            codeHash: hashToken(code),
            accountId,
            expiresAt: sql`now() + ${LINK_LIFETIME}`,
          })
          .returning({ expiresAt: deviceLinks.expiresAt });
        await tx
          .delete(deviceLinks)
          .where(lt(deviceLinks.expiresAt, sql`now()`));
        return { code, expiresAt: link.expiresAt.getTime() };
      },
    );
  }

  /**
   * Exchanges a code for a new device token. The code is consumed in the
   * same transaction, so it works exactly once.
   */
  async claim(input: string, name: string) {
    return this.db.transaction(async (tx) => {
      const [owner] = await tx
        .select({ id: deviceLinks.accountId })
        .from(deviceLinks)
        .where(eq(deviceLinks.codeHash, hashToken(normalizeCode(input))));
      if (!owner || !(await lockAccount(tx, owner.id)))
        throw new ApiError(
          400,
          'invalid_link_code',
          'This code is unknown, expired, or already used.',
        );
      const [link] = await tx
        .delete(deviceLinks)
        .where(
          and(
            eq(deviceLinks.codeHash, hashToken(normalizeCode(input))),
            eq(deviceLinks.accountId, owner.id),
            gt(deviceLinks.expiresAt, sql`clock_timestamp()`),
          ),
        )
        .returning({ accountId: deviceLinks.accountId });
      if (!link) {
        throw new ApiError(
          HttpStatus.BAD_REQUEST,
          'invalid_link_code',
          'This code is unknown, expired, or already used.',
        );
      }
      await tx
        .update(accounts)
        .set({ lastActiveAt: sql`now()`, warnedAt: null })
        .where(eq(accounts.id, link.accountId));
      return issueToken(tx, link.accountId, name, this.accounts.deviceLimit);
    });
  }
}
