import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp, resetDatabase } from './support/app.js';

describe('Error format (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    await resetDatabase();
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('unknown route: 404 not_found', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/nothing-here')
      .expect(404);
    expect(response.body).toEqual({
      error: { code: 'not_found', message: 'Not found.' },
    });
  });

  it('malformed JSON: 400 invalid_request', async () => {
    const response = await request(app.getHttpServer())
      .post('/v1/sessions')
      .set('Content-Type', 'application/json')
      .send('{"email":')
      .expect(400);
    expect(response.body.error.code).toBe('invalid_request');
  });

  it('body over 1 MB: 413 payload_too_large', async () => {
    const response = await request(app.getHttpServer())
      .post('/v1/sessions')
      .send({ email: 'a@example.com', password: 'x'.repeat(1_100_000) })
      .expect(413);
    expect(response.body.error.code).toBe('payload_too_large');
  });

  it('body under 1 MB but over the old 100 KB default is parsed', async () => {
    const response = await request(app.getHttpServer())
      .post('/v1/sessions')
      .send({
        deviceName: 'Phone',
        email: 'a@example.com',
        password: 'x'.repeat(200_000),
      })
      .expect(400);
    // Rejected by validation (password too long), not by the body parser.
    expect(response.body.error.details).toEqual([
      expect.stringMatching(/^password: /),
    ]);
  });
});
