import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { MAILER, type MailMessage } from '../src/mail/mailer.js';
import { Maintenance } from '../src/accounts/maintenance.js';
import { createTestApp, resetDatabase, query } from './support/app.js';

describe('Household lifecycle', () => {
  const email = 'family@example.com';
  const password = randomUUID();
  const credentials = { email, password, deviceName: 'Kitchen' };
  let app: NestExpressApplication;
  let config: ConfigService;
  const messages: MailMessage[] = [];
  const api = () => request(app.getHttpServer());
  const code = () => messages.at(-1)?.text.match(/^[0-9]{6}$/m)?.[0];
  beforeEach(async () => {
    await resetDatabase();
    messages.length = 0;
    app = await createTestApp([
      {
        token: MAILER,
        value: {
          send: async (m: MailMessage) => {
            messages.push(m);
          },
        },
      },
    ]);
    config = app.get(ConfigService);
    vi.stubEnv('EMAIL_VERIFICATION', 'false');
    vi.stubEnv('REGISTRATION_ENABLED', 'true');
    vi.stubEnv('DEVICE_LIMIT', '20');
    vi.stubEnv('ACCOUNT_INACTIVITY_DAYS', '0');
    vi.stubEnv('STATE_RATE_LIMIT', '20');
  });
  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });
  it('requires verification before signup and email changes, and notifies the old mailbox', async () => {
    config.set('EMAIL_VERIFICATION', true);
    await api().post('/v1/accounts').send(credentials).expect(400);
    await api().post('/v1/accounts').send({ email }).expect(202);
    expect(await query('select id from accounts')).toHaveLength(0);
    await api().post('/v1/accounts').send({ email }).expect(429);
    const body = { ...credentials, code: code() };
    const registration = await api()
      .post('/v1/accounts/confirm')
      .send(body)
      .expect(201);
    await api().post('/v1/accounts/confirm').send(body).expect(400);
    const auth = 'Bearer ' + registration.body.token;
    const next = 'other@example.com';
    await api()
      .put('/v1/account/email')
      .set('Authorization', auth)
      .send({ email: next, password })
      .expect(202);
    expect(messages.at(-1)?.to).toBe(next);
    await api()
      .post('/v1/account/email/confirm')
      .set('Authorization', auth)
      .send({ email: next, code: code() })
      .expect(204);
    expect(messages.at(-1)?.to).toBe(email);
    await api()
      .post('/v1/sessions')
      .send({ ...credentials, email: next })
      .expect(200);
    await api()
      .delete('/v1/account')
      .set('Authorization', auth)
      .send({ password })
      .expect(204);
    expect(messages.at(-1)?.to).toBe(next);
  });
  it('expires pending registrations and removes them without new requests', async () => {
    config.set('EMAIL_VERIFICATION', true);
    await api().post('/v1/accounts').send({ email }).expect(202);
    await query(
      "UPDATE registrations SET expires_at=now()-interval '1 minute'",
    );
    await api()
      .post('/v1/accounts/confirm')
      .send({ ...credentials, code: code() })
      .expect(400);
    await app.get(Maintenance).run();
    expect(await query('select 1 from registrations')).toHaveLength(0);
  });
  it('limits sessions, protects invitations and isolates revocations', async () => {
    config.set('DEVICE_LIMIT', 2);
    const primary = (
      await api().post('/v1/accounts').send(credentials).expect(201)
    ).body;
    const auth = 'Bearer ' + primary.token;
    const other = (
      await api().post('/v1/sessions').send(credentials).expect(200)
    ).body;
    await api().post('/v1/sessions').send(credentials).expect(409);
    await api()
      .post('/v1/device-links')
      .set('Authorization', auth)
      .send({ password: 'incorrect' })
      .expect(401);
    const link = (
      await api()
        .post('/v1/device-links')
        .set('Authorization', auth)
        .send({ password })
        .expect(201)
    ).body;
    const claim = () =>
      api()
        .post('/v1/device-links/claim')
        .send({ code: link.code, deviceName: 'Tablet' });
    await claim().expect(409);
    await api()
      .patch('/v1/devices/current')
      .set('Authorization', auth)
      .send({ name: '  Phone  ' })
      .expect(204);
    const list = (
      await api().get('/v1/devices').set('Authorization', auth).expect(200)
    ).body.devices;
    expect(list).toHaveLength(2);
    expect(list).toContainEqual(
      expect.objectContaining({ name: 'Phone', id: primary.deviceId }),
    );
    await api()
      .delete('/v1/devices/' + other.deviceId)
      .set('Authorization', auth)
      .send({ password })
      .expect(204);
    await api()
      .get('/v1/state')
      .set('Authorization', 'Bearer ' + other.token)
      .expect(401);
    await claim().expect(200);
    await api()
      .delete('/v1/devices/others')
      .set('Authorization', auth)
      .send({ password })
      .expect(204);
    expect(
      (await api().get('/v1/devices').set('Authorization', auth)).body.devices,
    ).toHaveLength(1);
  });
  it('expires old sessions without deleting dormant accounts by default', async () => {
    const { token } = (await api().post('/v1/accounts').send(credentials)).body;
    await query(
      "UPDATE device_tokens SET last_active_at=now()-interval '13 months'",
    );
    await query("UPDATE accounts SET last_active_at=now()-interval '5 years'");
    await api()
      .get('/v1/state')
      .set('Authorization', 'Bearer ' + token)
      .expect(401);
    const cleanup = app.get(Maintenance);
    await cleanup.run();
    expect(await query('select 1 from device_tokens')).toHaveLength(0);
    expect(await query('select 1 from accounts')).toHaveLength(1);
    config.set('ACCOUNT_INACTIVITY_DAYS', 365);
    await cleanup.run();
    expect(messages.at(-1)?.subject).toContain('inactivity');
    await api().post('/v1/sessions').send(credentials).expect(200);
    expect(
      await query('select 1 from accounts where warned_at is null'),
    ).toHaveLength(1);
  });
  it('enforces download budgets independently of uploads', async () => {
    config.set('STATE_RATE_LIMIT', 1);
    const { token } = (await api().post('/v1/accounts').send(credentials)).body;
    const get = () =>
      api()
        .get('/v1/state')
        .set('Authorization', 'Bearer ' + token);
    await get().expect(200);
    await get()
      .expect('Retry-After', /^[1-9]/)
      .expect(429);
    await api()
      .post('/v1/edits')
      .set('Authorization', 'Bearer ' + token)
      .send({ edits: [] })
      .expect(200);
  });

  it('allows exactly one concurrent registration confirmation', async () => {
    config.set('EMAIL_VERIFICATION', true);
    await api().post('/v1/accounts').send({ email }).expect(202);
    const body = { ...credentials, code: code() };
    const confirm = () => api().post('/v1/accounts/confirm').send(body);
    const results = await Promise.all([confirm(), confirm()]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 400,
    ]);
    expect(await query('select 1 from device_tokens')).toHaveLength(1);
  });
  it('rolls back a self-revocation and keeps other sessions only when requested', async () => {
    const primary = (
      await api().post('/v1/accounts').send(credentials).expect(201)
    ).body;
    const auth = 'Bearer ' + primary.token;
    const other = (
      await api().post('/v1/sessions').send(credentials).expect(200)
    ).body;
    await api()
      .delete('/v1/devices/' + primary.deviceId)
      .set('Authorization', auth)
      .send({ password })
      .expect(400);
    const change = (fields: object) =>
      api()
        .put('/v1/account/password')
        .set('Authorization', auth)
        .send(fields)
        .expect(204);
    const newPassword = randomUUID();
    await change({
      currentPassword: password,
      newPassword,
      disconnectOthers: false,
    });
    const read = () =>
      api()
        .get('/v1/state')
        .set('Authorization', 'Bearer ' + other.token);
    await read().expect(200);
    await change({ currentPassword: newPassword, newPassword: password });
    await read().expect(401);
  });
  it('purges only dormant households with an old warning and deletion explicitly enabled', async () => {
    await api().post('/v1/accounts').send(credentials).expect(201);
    config.set('ACCOUNT_INACTIVITY_DAYS', 365);
    await query(
      "UPDATE accounts SET last_active_at=now()-interval '400 days', warned_at=now()-interval '31 days'",
    );
    await app.get(Maintenance).run();
    expect(await query('select 1 from accounts')).toHaveLength(0);
    expect(messages.at(-1)?.subject).toContain('deleted');
  });

  it('disables registration without blocking existing sign-ins', async () => {
    await api().post('/v1/accounts').send(credentials).expect(201);
    config.set('REGISTRATION_ENABLED', false);
    await api().post('/v1/accounts').send(credentials).expect(404);
    await api()
      .post('/v1/accounts/confirm')
      .send({ ...credentials, code: 'AAAAAAAA' })
      .expect(404);
    await api().post('/v1/sessions').send(credentials).expect(200);
  });

  it('answers registration for an existing address like a new one and tells the owner', async () => {
    await api().post('/v1/accounts').send(credentials).expect(201);
    config.set('EMAIL_VERIFICATION', true);
    messages.length = 0;
    const existing = await api()
      .post('/v1/accounts')
      .send({ email })
      .expect(202);
    expect(existing.body).toEqual({ expiresAt: expect.any(Number) });
    expect(await query('select 1 from registrations')).toHaveLength(0);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      to: email,
      subject: 'Your Cardea account already exists',
    });
    expect(code()).toBeUndefined();
    // The same mail limits apply as for a new address.
    await api().post('/v1/accounts').send({ email }).expect(429);
    const fresh = 'new@example.com';
    await api().post('/v1/accounts').send({ email: fresh }).expect(202);
    await api().post('/v1/accounts').send({ email: fresh }).expect(429);
    const confirm = await api()
      .post('/v1/accounts/confirm')
      .send({ ...credentials, code: 'ABCDEFGH' })
      .expect(400);
    expect(confirm.body.error.code).toBe('invalid_verification_code');
  });

  it('queues a burst of password checks instead of refusing it', async () => {
    await api().post('/v1/accounts').send(credentials).expect(201);
    config.set('HASH_CONCURRENCY', 1);
    const logins = await Promise.all(
      [1, 2, 3].map(() => api().post('/v1/sessions').send(credentials)),
    );
    expect(logins.map((r) => r.status)).toEqual([200, 200, 200]);
  });

  it('explains security notices', async () => {
    const { token } = (
      await api().post('/v1/accounts').send(credentials).expect(201)
    ).body;
    const auth = 'Bearer ' + token;
    const newPassword = randomUUID();
    await api()
      .put('/v1/account/password')
      .set('Authorization', auth)
      .send({ currentPassword: password, newPassword })
      .expect(204);
    expect(messages.at(-1)).toMatchObject({
      to: email,
      subject: 'Your Cardea password changed',
    });
    expect(messages.at(-1)?.text).toMatch(/UTC\./);
    expect(messages.at(-1)?.text).toContain('Forgot password');

    const next = 'other@example.com';
    await api()
      .put('/v1/account/email')
      .set('Authorization', auth)
      .send({ email: next, password: newPassword })
      .expect(204);
    expect(messages.at(-1)).toMatchObject({
      to: email,
      subject: 'Your Cardea email changed',
    });
    expect(messages.at(-1)?.text).toContain('contact the operator');

    await api().post('/v1/password-reset').send({ email: next }).expect(202);
    await api()
      .post('/v1/password-reset/confirm')
      .send({ email: next, code: code(), newPassword: password })
      .expect(204);
    expect(messages.at(-1)).toMatchObject({
      to: next,
      subject: 'Your Cardea password was reset',
    });
    expect(messages.at(-1)?.text).toContain('All devices were disconnected');

    const { token: again } = (
      await api()
        .post('/v1/sessions')
        .send({ ...credentials, email: next })
        .expect(200)
    ).body;
    await api()
      .delete('/v1/account')
      .set('Authorization', 'Bearer ' + again)
      .send({ password })
      .expect(204);
    expect(messages.at(-1)).toMatchObject({
      to: next,
      subject: 'Your Cardea account was deleted',
    });
    expect(messages.at(-1)?.text).toContain('cannot be recovered');
  });

  it('lists devices in creation order', async () => {
    const first = (await api().post('/v1/accounts').send(credentials)).body;
    const second = (await api().post('/v1/sessions').send(credentials)).body;
    const third = (await api().post('/v1/sessions').send(credentials)).body;
    await query(
      "UPDATE device_tokens SET created_at = now() - (CASE id WHEN $1::uuid THEN 3 WHEN $2::uuid THEN 2 ELSE 1 END) * interval '1 minute'",
      [first.deviceId, second.deviceId],
    );
    const list = (
      await api()
        .get('/v1/devices')
        .set('Authorization', 'Bearer ' + third.token)
        .expect(200)
    ).body.devices as { id: string }[];
    expect(list.map((d) => d.id)).toEqual([
      first.deviceId,
      second.deviceId,
      third.deviceId,
    ]);
  });
});
