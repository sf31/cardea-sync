import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, isNull, lt, lte, sql } from 'drizzle-orm';
import type { Env } from '../config/env.js';
import { DATABASE, type Database } from '../database/database.module.js';
import {
  accounts,
  deviceTokens,
  deviceLinks,
  deletedAccountTokens,
  registrations,
  emailChanges,
  passwordResets,
  processedEdits,
} from '../database/schema.js';
import { LiveEvents } from '../live/live-events.js';

import { eraseAccount, DELETED_ACCOUNT_RETENTION } from './transactions.js';
import { Notices } from './notices.js';

@Injectable()
export class Maintenance implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: ConfigService<Env, true>,
    private readonly notices: Notices,
    private readonly events: LiveEvents,
  ) {}
  private stopped = false;

  onModuleInit() {
    // Defer the first sweep so temporary database downtime cannot block startup.
    this.schedule(60000);
  }
  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      this.run()
        .catch(() => Logger.error('Scheduled cleanup failed', 'Maintenance'))
        .finally(() => {
          if (!this.stopped) this.schedule(86400000);
        });
    }, delay);
    this.timer.unref();
  }
  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
  }
  async run() {
    for (const table of [
      registrations,
      emailChanges,
      passwordResets,
      deviceLinks,
    ]) {
      await this.db.delete(table).where(lte(table.expiresAt, sql`now()`));
    }
    await this.db
      .delete(processedEdits)
      .where(lt(processedEdits.processedAt, sql`now()-interval '30 days'`));
    await this.db
      .delete(deletedAccountTokens)
      .where(
        lte(
          deletedAccountTokens.deletedAt,
          sql`now()-${DELETED_ACCOUNT_RETENTION}`,
        ),
      );
    const expired = await this.db
      .delete(deviceTokens)
      .where(lte(deviceTokens.lastActiveAt, sql`now()-interval '12 months'`))
      .returning({
        account: deviceTokens.accountId,
        hash: deviceTokens.tokenHash,
      });
    for (const row of expired) this.events.tokenRevoked(row.account, row.hash);
    const days = this.config.get('ACCOUNT_INACTIVITY_DAYS', { infer: true });
    if (!days) return;
    // Never delete until a warning has been accepted by SMTP and 30 full days have elapsed.
    const warn = and(
      isNull(accounts.warnedAt),
      lte(accounts.lastActiveAt, sql`now()-make_interval(days=>${days - 30})`),
    );
    const due = and(
      lte(accounts.warnedAt, sql`now()-interval '30 days'`),
      lte(accounts.lastActiveAt, sql`now()-make_interval(days=>${days})`),
    );
    const candidates = await this.db
      .select({ id: accounts.id, email: accounts.email })
      .from(accounts)
      .where(warn);
    for (const { id, email } of candidates) {
      if (
        await this.notices.deliver(
          email,
          'Cardea account inactivity',
          'Sign in to Cardea within 30 days to prevent deletion of your inactive account.',
        )
      ) {
        await this.db
          .update(accounts)
          .set({ warnedAt: sql`now()` })
          .where(and(eq(accounts.id, id), eq(accounts.email, email), warn));
      }
    }
    const removals = await this.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(due);
    for (const { id } of removals) {
      const email = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .select({ email: accounts.email })
          .from(accounts)
          .where(and(eq(accounts.id, id), due))
          .for('update');
        if (!row) return;
        await eraseAccount(tx, id);
        return row.email;
      });
      if (email) {
        this.events.accountDeleted(id);
        this.notices.notify(email, 'accountExpired');
      }
    }
  }
}
