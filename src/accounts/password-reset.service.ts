import { Inject, Injectable } from '@nestjs/common';
import { eq, lt, sql } from 'drizzle-orm';
import { ApiError, featureDisabled } from '../common/api-error.js';
import { DATABASE, type Database } from '../database/database.module.js';
import { accounts, passwordResets, emailChanges } from '../database/schema.js';
import { LiveEvents } from '../live/live-events.js';
import { revoke } from './transactions.js';
import { Notices } from './notices.js';
import { Budgets } from './rate-limit.js';
import { Passwords } from './password.js';
import { challenge, consume } from './verification.js';
import { generateEmailCode } from './codes.js';

export const passwordResetDisabled = () =>
  featureDisabled('Password reset is not enabled on this server.');
@Injectable()
export class PasswordResetService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly notices: Notices,
    private readonly passwords: Passwords,
    private readonly budgets: Budgets,
    private readonly events: LiveEvents,
  ) {}
  get enabled() {
    return this.notices.enabled;
  }
  async request(email: string) {
    await this.budgets.email(email);
    const code = generateEmailCode();
    const found = await this.db.transaction(async (tx) => {
      const [account] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.email, email))
        .for('update');
      await tx
        .delete(passwordResets)
        .where(lt(passwordResets.expiresAt, sql`now()`));
      if (!account) return false;
      const values = challenge(code);
      await tx
        .insert(passwordResets)
        .values({ accountId: account.id, ...values })
        .onConflictDoUpdate({ target: passwordResets.accountId, set: values });
      return true;
    });
    if (found)
      this.notices.code(email, 'Your Cardea password reset code', code);
  }
  async confirm(email: string, code: string, password: string) {
    // The slot is taken before the transaction, so waiting holds no locks.
    const result = await this.passwords.slot((hasher) =>
      this.db.transaction(async (tx) => {
        const [account] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(eq(accounts.email, email))
          .for('update');
        if (
          !account ||
          !(await consume(
            tx,
            passwordResets,
            eq(passwordResets.accountId, account.id),
            code,
          ))
        )
          return null;
        const passwordHash = await hasher.hash(password);
        await tx
          .update(accounts)
          .set({ passwordHash, lastActiveAt: sql`now()`, warnedAt: null })
          .where(eq(accounts.id, account.id));
        await tx
          .delete(emailChanges)
          .where(eq(emailChanges.accountId, account.id));
        return { id: account.id, removed: await revoke(tx, account.id) };
      }),
    );
    if (!result)
      throw new ApiError(
        400,
        'invalid_reset_code',
        'This code is unknown, expired, or already used.',
      );
    for (const { hash } of result.removed)
      this.events.tokenRevoked(result.id, hash);
    this.notices.notify(email, 'passwordReset');
  }
}
