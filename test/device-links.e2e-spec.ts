import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp, query, resetDatabase } from './support/app.js';

const email = 'home@example.com';
const password = 'correct horse battery';

describe('Device linking (e2e)', () => {
  let app: NestExpressApplication;
  let token: string;
  const api = () => request(app.getHttpServer());

  const createLink = async (as = token) =>
    (
      await api()
        .post('/v1/device-links')
        .set('Authorization', `Bearer ${as}`)
        .send({ password })
        .expect(201)
    ).body as { code: string; expiresAt: number };
  const claim = (code: unknown) =>
    api().post('/v1/device-links/claim').send({ code, deviceName: 'Phone' });

  beforeEach(async () => {
    await resetDatabase();
    app = await createTestApp();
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

  it('creates a code that expires in about 15 minutes', async () => {
    const before = Date.now();
    const link = await createLink();
    expect(link.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{8}$/);
    expect(link.expiresAt).toBeGreaterThan(before + 14.5 * 60_000);
    expect(link.expiresAt).toBeLessThan(Date.now() + 15.5 * 60_000);
    const [row] = await query<{ code_hash: string }>(
      'SELECT code_hash FROM device_links',
    );
    expect(row.code_hash).not.toBe(link.code);
  });

  it('requires a signed-in device to create a code: 401', async () => {
    await api().post('/v1/device-links').expect(401);
  });

  it('signs a new device in to the same account', async () => {
    const { code } = await createLink();
    const response = await claim(code).expect(200);
    const newToken = response.body.token as string;
    expect(newToken).toMatch(/^[\w-]{43}$/);
    expect(newToken).not.toBe(token);

    await api()
      .post('/v1/edits')
      .set('Authorization', `Bearer ${token}`)
      .send({
        edits: [
          {
            editId: crypto.randomUUID(),
            entity: 'item',
            id: '00000000-0000-4000-8000-000000000001',
            op: 'set',
            fields: { name: 'Milk', completedAt: null },
          },
        ],
      })
      .expect(200);
    const state = await api()
      .get('/v1/state')
      .set('Authorization', `Bearer ${newToken}`)
      .expect(200);
    expect(state.body.items).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000001',
        name: 'Milk',
        completedAt: null,
      },
    ]);
  });

  it('accepts a code typed in lowercase with spaces', async () => {
    const { code } = await createLink();
    await claim(`  ${code.toLowerCase()} `).expect(200);
  });

  it('works only once', async () => {
    const { code } = await createLink();
    await claim(code).expect(200);
    const again = await claim(code).expect(400);
    expect(again.body).toEqual({
      error: {
        code: 'invalid_link_code',
        message: 'This code is unknown, expired, or already used.',
      },
    });
  });

  it('lets exactly one of two simultaneous claims succeed', async () => {
    const { code } = await createLink();
    const statuses = (await Promise.all([claim(code), claim(code)]))
      .map((response) => response.status)
      .sort((a, b) => a - b);
    expect(statuses).toEqual([200, 400]);
  });

  it('rejects an expired code', async () => {
    const { code } = await createLink();
    await query(
      "UPDATE device_links SET expires_at = now() - interval '1 second'",
    );
    const response = await claim(code).expect(400);
    expect(response.body.error.code).toBe('invalid_link_code');
  });

  it('rejects an unknown code', async () => {
    const response = await claim('ABCDEFGH').expect(400);
    expect(response.body.error.code).toBe('invalid_link_code');
  });

  it.each([
    ['a missing code', {}],
    ['a code that is not a string', { code: 12345678 }],
    ['an unknown field', { code: 'ABCDEFGH', device: 'tablet' }],
  ])('rejects %s: 400 invalid_request', async (_case, body) => {
    const response = await api()
      .post('/v1/device-links/claim')
      .send(body)
      .expect(400);
    expect(response.body.error.code).toBe('invalid_request');
  });

  it('allows several codes at once, and purges expired ones', async () => {
    const first = await createLink();
    await query(
      "UPDATE device_links SET expires_at = now() - interval '1 second'",
    );
    const second = await createLink();
    const third = await createLink();
    expect(await query('SELECT 1 FROM device_links')).toHaveLength(2);
    await claim(first.code).expect(400);
    await claim(second.code).expect(200);
    await claim(third.code).expect(200);
  });

  it('removes codes when the account is deleted', async () => {
    const { code } = await createLink();
    await api()
      .delete('/v1/account')
      .set('Authorization', `Bearer ${token}`)
      .send({ password })
      .expect(204);
    expect(await query('SELECT 1 FROM device_links')).toHaveLength(0);
    await claim(code).expect(400);
  });
});
