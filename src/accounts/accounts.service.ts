import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Env } from '../config/env.js';
import {
  ApiError,
  featureDisabled,
  invalidCredentials,
} from '../common/api-error.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import {
  accounts,
  deviceTokens,
  deviceLinks,
  registrations,
  emailChanges,
  passwordResets,
} from '../database/schema.js';
import { LiveEvents } from '../live/live-events.js';
import { type DeviceSession } from './token-verifier.js';
import {
  eraseAccount,
  revoke,
  activeToken,
  lockSession,
  lockAccount,
} from './transactions.js';
import { issueToken } from './tokens.js';
import { type Hasher, Passwords } from './password.js';
import { Notices } from './notices.js';
import { Budgets } from './rate-limit.js';
import { generateEmailCode } from './codes.js';
import { challenge, consume, CODE_LIFETIME_MS } from './verification.js';
import type { Credentials, ChangePassword } from './accounts.schemas.js';

const taken = () =>
  new ApiError(
    409,
    'email_taken',
    'An account with this email already exists.',
  );
const invalidCode = () =>
  new ApiError(
    400,
    'invalid_verification_code',
    'Invalid or expired verification code.',
  );

@Injectable()
export class AccountsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly config: ConfigService<Env, true>,
    private readonly events: LiveEvents,
    private readonly passwords: Passwords,
    private readonly notices: Notices,
    private readonly budgets: Budgets,
  ) {}
  private get verificationEnabled() {
    return this.config.get('EMAIL_VERIFICATION', { infer: true });
  }
  get deviceLimit() {
    return this.config.get('DEVICE_LIMIT', { infer: true });
  }
  private ensureRegistration() {
    if (!this.config.get('REGISTRATION_ENABLED', { infer: true }))
      throw featureDisabled('Registration disabled.');
  }

  async register(body: Credentials | { email: string }, ip: string) {
    this.ensureRegistration();
    const hasCredentials = 'password' in body;
    if (this.verificationEnabled === hasCredentials)
      throw new ApiError(
        400,
        'invalid_request',
        'Incorrect registration fields.',
        ['Check server verification settings.'],
      );
    await this.budgets.take('REGISTRATION_RATE_LIMIT', ip);
    if (hasCredentials) return this.create(body);
    const { email } = body;
    // Same limits and answer whether or not the account exists, so this
    // route does not reveal registered addresses. The owner is told instead.
    await this.budgets.email(email);
    if (await this.exists(email)) {
      this.notices.notify(email, 'accountExists');
      return { expiresAt: Date.now() + CODE_LIFETIME_MS };
    }
    const code = generateEmailCode();
    const values = challenge(code);
    const [row] = await this.db
      .insert(registrations)
      .values({ email, ...values })
      .onConflictDoUpdate({ target: registrations.email, set: values })
      .returning({ expiresAt: registrations.expiresAt });
    this.notices.code(email, 'Confirm your Cardea registration', code);
    return { expiresAt: row.expiresAt.getTime() };
  }

  async create(body: Credentials, code?: string) {
    this.ensureRegistration();
    if ((code !== undefined) !== this.verificationEnabled)
      throw featureDisabled('Verification disabled.');
    const { email, password, deviceName } = body;
    // The slot is taken before the transaction, so waiting holds no locks.
    const result = await this.passwords.slot((hasher) =>
      this.db.transaction(async (tx) => {
        if (
          code !== undefined &&
          !(await consume(
            tx,
            registrations,
            eq(registrations.email, email),
            code,
          ))
        )
          return null;
        const passwordHash = await hasher.hash(password);
        const [account] = await tx
          .insert(accounts)
          .values({ email, passwordHash })
          .onConflictDoNothing()
          .returning({ id: accounts.id });
        if (!account) throw taken();
        return issueToken(tx, account.id, deviceName, this.deviceLimit);
      }),
    );
    if (!result) throw invalidCode();
    return result;
  }

  async logIn({ email, password, deviceName }: Credentials) {
    const [before] = await this.db
      .select()
      .from(accounts)
      .where(eq(accounts.email, email));
    if (!(await this.passwords.matches(password, before?.passwordHash)))
      throw invalidCredentials();
    return this.db.transaction(async (tx) => {
      const account = await lockAccount(tx, before.id);
      if (
        !account ||
        account.passwordHash !== before.passwordHash ||
        account.email !== email
      )
        throw invalidCredentials();
      await tx
        .update(accounts)
        .set({ lastActiveAt: sql`now()`, warnedAt: null })
        .where(eq(accounts.id, account.id));
      return issueToken(tx, account.id, deviceName, this.deviceLimit);
    });
  }

  /**
   * Checks the shared password, then runs `work` in a transaction holding
   * the account lock. One hashing slot covers both, so `work` can hash
   * without waiting while it holds the lock.
   */
  async authorized<T>(
    session: DeviceSession,
    password: string,
    work: (
      tx: Transaction,
      account: typeof accounts.$inferSelect,
      hasher: Hasher,
    ) => Promise<T>,
  ) {
    return this.passwords.slot(async (hasher) => {
      const [before] = await this.db
        .select()
        .from(accounts)
        .where(eq(accounts.id, session.accountId));
      if (!(await hasher.matches(password, before?.passwordHash)))
        throw invalidCredentials();
      return this.db.transaction(async (tx) => {
        const account = await lockSession(tx, session);
        if (
          account.passwordHash !== before.passwordHash ||
          account.email !== before.email
        )
          throw invalidCredentials();
        return work(tx, account, hasher);
      });
    });
  }

  async logOut(session: DeviceSession) {
    await this.db.transaction(async (tx) => {
      await lockSession(tx, session);
      await tx
        .delete(deviceTokens)
        .where(eq(deviceTokens.tokenHash, session.tokenHash));
    });
    this.events.tokenRevoked(session.accountId, session.tokenHash);
  }

  async changePassword(session: DeviceSession, body: ChangePassword) {
    const { email, removed } = await this.authorized(
      session,
      body.currentPassword,
      async (tx, { id, email }, hasher) => {
        const passwordHash = await hasher.hash(body.newPassword);
        await tx
          .update(accounts)
          .set({ passwordHash })
          .where(eq(accounts.id, id));
        await tx.delete(passwordResets).where(eq(passwordResets.accountId, id));
        await tx.delete(emailChanges).where(eq(emailChanges.accountId, id));
        if (!body.disconnectOthers)
          await tx.delete(deviceLinks).where(eq(deviceLinks.accountId, id));
        return {
          email,
          removed: body.disconnectOthers
            ? await revoke(tx, id, session.tokenHash)
            : [],
        };
      },
    );
    for (const { hash } of removed)
      this.events.tokenRevoked(session.accountId, hash);
    this.notices.notify(email, 'passwordChanged');
  }

  private async exists(email: string) {
    const [row] = await this.db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.email, email));
    return !!row;
  }

  private async replaceEmail(tx: Transaction, id: string, email: string) {
    try {
      await tx.update(accounts).set({ email }).where(eq(accounts.id, id));
    } catch (e) {
      if (
        e instanceof Error &&
        (e.cause as { code?: string })?.code === '23505'
      )
        throw taken();
      throw e;
    }
    await tx.delete(passwordResets).where(eq(passwordResets.accountId, id));
    await tx.delete(emailChanges).where(eq(emailChanges.accountId, id));
  }

  async changeEmail(session: DeviceSession, password: string, email: string) {
    const code = generateEmailCode();
    const result = await this.authorized(
      session,
      password,
      async (tx, account) => {
        if (!this.verificationEnabled) {
          await this.replaceEmail(tx, account.id, email);
          return account.email;
        }
        const [existing] = await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(eq(accounts.email, email));
        if (existing) throw taken();
        await this.budgets.email(email);
        const values = { email, ...challenge(code) };
        const [row] = await tx
          .insert(emailChanges)
          .values({ accountId: account.id, ...values })
          .onConflictDoUpdate({ target: emailChanges.accountId, set: values })
          .returning({ expiresAt: emailChanges.expiresAt });
        return { expiresAt: row.expiresAt.getTime() };
      },
    );
    if (typeof result === 'string') {
      this.notices.notify(result, 'emailChanged');
      return;
    }
    this.notices.code(email, 'Confirm your new Cardea email', code);
    return result;
  }

  async confirmEmail(session: DeviceSession, email: string, code: string) {
    if (!this.verificationEnabled)
      throw featureDisabled('Verification disabled.');
    const previous = await this.db.transaction(async (tx) => {
      const account = await lockSession(tx, session);
      if (
        !(await consume(
          tx,
          emailChanges,
          and(
            eq(emailChanges.accountId, account.id),
            eq(emailChanges.email, email),
          )!,
          code,
        ))
      )
        return null;
      await this.replaceEmail(tx, account.id, email);
      return account.email;
    });
    if (!previous) throw invalidCode();
    this.notices.notify(previous, 'emailChanged');
  }

  async devices(session: DeviceSession) {
    const devices = await this.db
      .select({
        id: deviceTokens.id,
        name: deviceTokens.name,
        createdAt: deviceTokens.createdAt,
        lastActiveAt: deviceTokens.lastActiveAt,
      })
      .from(deviceTokens)
      .where(and(eq(deviceTokens.accountId, session.accountId), activeToken))
      .orderBy(asc(deviceTokens.createdAt), asc(deviceTokens.id));
    return {
      devices: devices.map((d) => ({
        ...d,
        createdAt: d.createdAt.getTime(),
        lastActiveAt: d.lastActiveAt.getTime(),
      })),
    };
  }

  async rename(session: DeviceSession, name: string) {
    await this.db.transaction(async (tx) => {
      await lockSession(tx, session);
      await tx
        .update(deviceTokens)
        .set({ name })
        .where(eq(deviceTokens.tokenHash, session.tokenHash));
    });
  }

  async disconnect(
    session: DeviceSession,
    password: string,
    deviceId?: string,
  ) {
    const removed = await this.authorized(
      session,
      password,
      async (tx, { id }) => {
        if (!deviceId) return revoke(tx, id, session.tokenHash);
        const [device] = await tx
          .delete(deviceTokens)
          .where(
            and(
              eq(deviceTokens.accountId, id),
              eq(deviceTokens.id, deviceId),
              activeToken,
            ),
          )
          .returning({ hash: deviceTokens.tokenHash });
        if (!device) throw new ApiError(404, 'not_found', 'Device not found.');
        if (device.hash === session.tokenHash)
          throw new ApiError(
            400,
            'invalid_request',
            'Use logout for this device.',
          );
        return [device];
      },
    );
    for (const { hash } of removed)
      this.events.tokenRevoked(session.accountId, hash);
  }

  async deleteAccount(session: DeviceSession, password: string) {
    const email = await this.authorized(
      session,
      password,
      async (tx, account) => {
        await eraseAccount(tx, account.id);
        return account.email;
      },
    );
    this.events.accountDeleted(session.accountId);
    this.notices.notify(email, 'accountDeleted');
  }
}
