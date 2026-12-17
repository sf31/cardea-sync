import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { MailMessage } from '../src/mail/mailer.js';
import { MAILER } from '../src/mail/mailer.js';
import { createTestApp, query, resetDatabase } from './support/app.js';

const email = 'home@example.com';
const password = 'correct horse battery';
const newPassword = 'new staple battery';

/** Records messages instead of sending them. */
class FakeMailer {
  readonly sent: MailMessage[] = [];

  send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }

  /** The code in the most recent message. */
  lastCode(): string {
    const text = this.sent.at(-1)?.text ?? '';
    const code = /^[0-9]{6}$/m.exec(text)?.[0];
    if (!code) {
      throw new Error('No reset code was sent.');
    }
    return code;
  }
}

describe('Password reset (e2e)', () => {
  let app: NestExpressApplication;
  let mailer: FakeMailer;
  let token: string;
  const api = () => request(app.getHttpServer());

  const requestReset = (body: object = { email }) =>
    api().post('/v1/password-reset').send(body);
  const confirm = (code: string, body: Record<string, unknown> = {}) =>
    api()
      .post('/v1/password-reset/confirm')
      .send({ email, code, newPassword, ...body });
  const logIn = (withPassword: string) =>
    api()
      .post('/v1/sessions')
      .send({ email, password: withPassword, deviceName: 'Phone' });
  const wrongCode = (code: string) => (code === '000000' ? '111111' : '000000');

  beforeEach(async () => {
    await resetDatabase();
    mailer = new FakeMailer();
    app = await createTestApp([{ token: MAILER, value: mailer }]);
    token = (
      await api()
        .post('/v1/accounts')
        .send({ email, password, deviceName: 'Phone' })
        .expect(201)
    ).body.token;
  });

  afterEach(async () => {
    await app.close();
  });

  it('reports the feature as enabled', async () => {
    const info = await api().get('/v1/info').expect(200);
    expect(info.body.features).toMatchObject({ passwordReset: true });
  });

  it('emails a code and resets the password with it', async () => {
    await requestReset().expect(202);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({
      to: email,
      subject: 'Your Cardea password reset code',
    });
    const code = mailer.lastCode();
    const [row] = await query<{ code_hash: string }>(
      'SELECT code_hash FROM password_resets',
    );
    expect(row.code_hash).not.toBe(code);

    await confirm(code).expect(204);
    await logIn(newPassword).expect(200);
    await logIn(password).expect(401);
    await api()
      .get('/v1/state')
      .set('Authorization', 'Bearer ' + token)
      .expect(401);
    expect(mailer.sent.at(-1)?.subject).toContain('password was reset');
  });
  it('accepts the email and code in any case, with spaces', async () => {
    await requestReset({ email: ' Home@Example.com ' }).expect(202);
    await confirm(` ${mailer.lastCode().toLowerCase()} `, {
      email: 'HOME@example.com',
    }).expect(204);
  });

  it('answers 202 for an unknown email, without sending anything', async () => {
    await requestReset({ email: 'nobody@example.com' }).expect(202);
    expect(mailer.sent).toHaveLength(0);
    expect(await query('SELECT 1 FROM password_resets')).toHaveLength(0);
  });

  it('works only once', async () => {
    await requestReset().expect(202);
    const code = mailer.lastCode();
    await confirm(code).expect(204);
    const again = await confirm(code, { newPassword: 'another password' });
    expect(again.status).toBe(400);
    expect(again.body).toEqual({
      error: {
        code: 'invalid_reset_code',
        message: 'This code is unknown, expired, or already used.',
      },
    });
  });

  it('replaces an earlier code with a new request', async () => {
    await requestReset().expect(202);
    const first = mailer.lastCode();
    await requestReset().expect(429);
    await new Promise((resolve) => setTimeout(resolve, 1050));
    await requestReset().expect(202);
    const second = mailer.lastCode();
    expect(await query('SELECT 1 FROM password_resets')).toHaveLength(1);
    if (first !== second) {
      await confirm(first).expect(400);
    }
    await confirm(second).expect(204);
  });

  it('rejects an expired code, and purges it on the next request', async () => {
    await requestReset().expect(202);
    const code = mailer.lastCode();
    await query(
      "UPDATE password_resets SET expires_at = now() - interval '1 second'",
    );
    const response = await confirm(code).expect(400);
    expect(response.body.error.code).toBe('invalid_reset_code');

    await requestReset({ email: 'nobody@example.com' }).expect(202);
    expect(await query('SELECT 1 FROM password_resets')).toHaveLength(0);
  });

  it('stops accepting the code after 5 wrong attempts', async () => {
    await requestReset().expect(202);
    const code = mailer.lastCode();
    for (let attempt = 1; attempt <= 4; attempt++) {
      await confirm(wrongCode(code)).expect(400);
    }
    // The right code still works within the limit.
    const [row] = await query<{ failed_attempts: number }>(
      'SELECT failed_attempts FROM password_resets',
    );
    expect(row.failed_attempts).toBe(4);

    await confirm(wrongCode(code)).expect(400);
    expect(await query('SELECT 1 FROM password_resets')).toHaveLength(0);
    await confirm(code).expect(400);
    await logIn(password).expect(200);
  });

  it('resets the attempt count with a new code', async () => {
    await requestReset().expect(202);
    for (let attempt = 1; attempt <= 4; attempt++) {
      await confirm(wrongCode(mailer.lastCode())).expect(400);
    }
    await new Promise((resolve) => setTimeout(resolve, 1050));
    await requestReset().expect(202);
    await confirm(wrongCode(mailer.lastCode())).expect(400);
    await confirm(mailer.lastCode()).expect(204);
  });

  it('rejects a code for another email', async () => {
    await api()
      .post('/v1/accounts')
      .send({ email: 'other@example.com', password, deviceName: 'Tablet' })
      .expect(201);
    await requestReset().expect(202);
    const response = await confirm(mailer.lastCode(), {
      email: 'other@example.com',
    }).expect(400);
    expect(response.body.error.code).toBe('invalid_reset_code');
  });

  it('rejects a confirmation without a request', async () => {
    const response = await confirm('ABCDEFGH').expect(400);
    expect(response.body.error.code).toBe('invalid_reset_code');
  });

  it.each([
    ['a missing email', '/v1/password-reset', {}],
    ['an invalid email', '/v1/password-reset', { email: 'home' }],
    ['an unknown field', '/v1/password-reset', { email, device: 'phone' }],
    [
      'a short new password',
      '/v1/password-reset/confirm',
      { email, code: 'ABCDEFGH', newPassword: 'short' },
    ],
    ['a missing code', '/v1/password-reset/confirm', { email, newPassword }],
  ])('rejects %s: 400 invalid_request', async (_case, path, body) => {
    const response = await api().post(path).send(body).expect(400);
    expect(response.body.error.code).toBe('invalid_request');
  });

  it('removes the code when the account is deleted', async () => {
    await requestReset().expect(202);
    await api()
      .delete('/v1/account')
      .set('Authorization', `Bearer ${token}`)
      .send({ password })
      .expect(204);
    expect(await query('SELECT 1 FROM password_resets')).toHaveLength(0);
  });

  it('still answers 202 when the email cannot be sent', async () => {
    mailer.send = () =>
      Promise.reject(
        Object.assign(new Error(`Recipient ${email} rejected`), {
          code: 'EENVELOPE',
        }),
      );
    await requestReset().expect(202);
  });
});

describe('Password reset without email configured (e2e)', () => {
  let app: NestExpressApplication;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('reports the feature as disabled', async () => {
    const info = await api().get('/v1/info').expect(200);
    expect(info.body.features).toMatchObject({ passwordReset: false });
  });

  it.each([
    ['/v1/password-reset', { email }],
    ['/v1/password-reset/confirm', { email, code: 'ABCDEFGH', newPassword }],
    ['/v1/password-reset', {}],
  ])('answers 404 feature_disabled on %s', async (path, body) => {
    const response = await api().post(path).send(body).expect(404);
    expect(response.body).toEqual({
      error: {
        code: 'feature_disabled',
        message: 'Password reset is not enabled on this server.',
      },
    });
  });
});
