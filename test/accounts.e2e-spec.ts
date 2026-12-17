import type { NestExpressApplication } from '@nestjs/platform-express';
import { getOptionsToken } from '@nestjs/throttler';
import request from 'supertest';
import { rateLimitOptions } from '../src/accounts/rate-limit.js';
import { createTestApp, query, resetDatabase } from './support/app.js';

const email = 'home@example.com';
const password = 'correct horse battery';

describe('Accounts and sessions (e2e)', () => {
  let app: NestExpressApplication;
  const api = () => request(app.getHttpServer());

  const createAccount = async (body = { email, password }) => {
    const response = await api()
      .post('/v1/accounts')
      .send({ ...body, deviceName: 'Phone' })
      .expect(201);
    return response.body.token as string;
  };
  const logIn = async (body = { email, password }) => {
    const response = await api()
      .post('/v1/sessions')
      .send({ ...body, deviceName: 'Phone' })
      .expect(200);
    return response.body.token as string;
  };
  const getAuthenticated = (token: string) =>
    api().put('/v1/account/password').set('Authorization', `Bearer ${token}`);

  beforeEach(async () => {
    await resetDatabase();
    app = await createTestApp();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /v1/accounts', () => {
    it('creates an account and returns a token', async () => {
      const token = await createAccount();
      expect(token).toMatch(/^[\w-]{43}$/);
    });

    it('stores the email trimmed and lowercased, and only hashes', async () => {
      const token = await createAccount({
        email: '  Home@Example.COM ',
        password,
      });
      const [account] = await query<{ email: string; password_hash: string }>(
        'SELECT email, password_hash FROM accounts',
      );
      expect(account.email).toBe(email);
      expect(account.password_hash).not.toContain(password);
      const tokens = await query<{ token_hash: string }>(
        'SELECT token_hash FROM device_tokens',
      );
      expect(tokens).toHaveLength(1);
      expect(tokens[0].token_hash).not.toBe(token);
    });

    it('rejects an email already taken, ignoring case: 409', async () => {
      await createAccount();
      const response = await api()
        .post('/v1/accounts')
        .send({ deviceName: 'Phone', email: 'HOME@example.com', password })
        .expect(409);
      expect(response.body).toEqual({
        error: {
          code: 'email_taken',
          message: 'An account with this email already exists.',
        },
      });
    });

    it.each([
      ['an invalid email', { email: 'not-an-email', password }],
      ['a short password', { email, password: 'short' }],
      ['a missing field', { email }],
      ['an unknown field', { email, password, name: 'Home' }],
    ])('rejects %s: 400 invalid_request', async (_case, body) => {
      const response = await api().post('/v1/accounts').send(body).expect(400);
      expect(response.body.error.code).toBe('invalid_request');
      expect(response.body.error.details.length).toBeGreaterThan(0);
    });
  });

  describe('POST /v1/sessions', () => {
    it('logs in with the right password, ignoring email case', async () => {
      await createAccount();
      const token = await logIn({ email: 'Home@Example.com', password });
      await getAuthenticated(token)
        .send({ currentPassword: password, newPassword: password })
        .expect(204);
    });

    it('gives the same 401 for a wrong password and an unknown email', async () => {
      await createAccount();
      const wrongPassword = await api()
        .post('/v1/sessions')
        .send({ deviceName: 'Phone', email, password: 'wrong password' })
        .expect(401);
      const unknownEmail = await api()
        .post('/v1/sessions')
        .send({ deviceName: 'Phone', email: 'nobody@example.com', password })
        .expect(401);
      expect(wrongPassword.body).toEqual({
        error: {
          code: 'invalid_credentials',
          message: 'Email or password is incorrect.',
        },
      });
      expect(unknownEmail.body).toEqual(wrongPassword.body);
    });
  });

  describe('authentication', () => {
    it.each([
      ['no header', undefined],
      ['an unknown token', 'Bearer unknown-token'],
      ['a malformed header', 'Token abc'],
    ])('rejects %s: 401 unauthenticated', async (_case, header) => {
      const req = api().delete('/v1/sessions/current');
      if (header) {
        req.set('Authorization', header);
      }
      const response = await req.expect(401);
      expect(response.body.error.code).toBe('unauthenticated');
    });
  });

  describe('DELETE /v1/sessions/current', () => {
    it('revokes only the calling device', async () => {
      const first = await createAccount();
      const second = await logIn();

      await api()
        .delete('/v1/sessions/current')
        .set('Authorization', `Bearer ${first}`)
        .expect(204);

      const revoked = await api()
        .delete('/v1/sessions/current')
        .set('Authorization', `Bearer ${first}`)
        .expect(401);
      expect(revoked.body.error.code).toBe('unauthenticated');
      await getAuthenticated(second)
        .send({ currentPassword: password, newPassword: password })
        .expect(204);
    });
  });

  describe('PUT /v1/account/password', () => {
    it('changes the password and keeps existing tokens', async () => {
      const token = await createAccount();
      const newPassword = 'a brand new password';

      await getAuthenticated(token)
        .send({ currentPassword: password, newPassword })
        .expect(204);

      await api()
        .post('/v1/sessions')
        .send({ email, password, deviceName: 'Phone' })
        .expect(401);
      await logIn({ email, password: newPassword });
      await getAuthenticated(token)
        .send({ currentPassword: newPassword, newPassword: password })
        .expect(204);
    });

    it('rejects a wrong current password: 401 invalid_credentials', async () => {
      const token = await createAccount();
      const response = await getAuthenticated(token)
        .send({ currentPassword: 'wrong password', newPassword: 'whatever123' })
        .expect(401);
      expect(response.body.error.code).toBe('invalid_credentials');
    });
  });

  describe('DELETE /v1/account', () => {
    const deleteAccount = (token: string, body: object) =>
      api()
        .delete('/v1/account')
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    it('rejects a wrong password and keeps the account', async () => {
      const token = await createAccount();
      const response = await deleteAccount(token, {
        password: 'wrong password',
      }).expect(401);
      expect(response.body.error.code).toBe('invalid_credentials');
      await logIn();
    });

    it('deletes the account; other devices get 410; the email is free', async () => {
      const first = await createAccount();
      const second = await logIn();

      await deleteAccount(first, { password }).expect(204);

      const gone = await api()
        .delete('/v1/sessions/current')
        .set('Authorization', `Bearer ${second}`)
        .expect(410);
      expect(gone.body).toEqual({
        error: {
          code: 'account_deleted',
          message: 'This account was deleted.',
        },
      });
      await api()
        .post('/v1/sessions')
        .send({ email, password, deviceName: 'Phone' })
        .expect(401);
      expect(await query('SELECT 1 FROM accounts')).toHaveLength(0);
      expect(await query('SELECT 1 FROM device_tokens')).toHaveLength(0);

      await createAccount();
    });

    it('answers 401 once the 180 days have passed, and purges old hashes', async () => {
      const first = await createAccount();
      await deleteAccount(first, { password }).expect(204);
      await query(
        "UPDATE deleted_account_tokens SET deleted_at = now() - interval '181 days'",
      );

      await api()
        .delete('/v1/sessions/current')
        .set('Authorization', `Bearer ${first}`)
        .expect(401);

      // Deleting another account purges the expired hash.
      const other = await createAccount();
      await deleteAccount(other, { password }).expect(204);
      expect(await query('SELECT 1 FROM deleted_account_tokens')).toHaveLength(
        1,
      );
    });
  });

  describe('rate limiting', () => {
    it('allows the limit across endpoints, then 429 with Retry-After', async () => {
      await app.close();
      app = await createTestApp([
        { token: getOptionsToken(), value: rateLimitOptions(3) },
      ]);
      const body = {
        deviceName: 'Phone',
        email: 'nobody@example.com',
        password,
      };

      await api().post('/v1/sessions').send(body).expect(401);
      await api().post('/v1/accounts').send({ email: 'bad' }).expect(400);
      await api().delete('/v1/sessions/current').expect(401);

      const limited = await api().post('/v1/sessions').send(body).expect(429);
      expect(limited.body.error.code).toBe('rate_limited');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    });
  });
});
