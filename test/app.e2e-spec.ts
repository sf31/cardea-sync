import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './support/app.js';

describe('Server info (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /v1/info', () => {
    return request(app.getHttpServer())
      .get('/v1/info')
      .expect(200)
      .expect((res) => {
        expect(res.body).toMatchObject({
          protocolVersion: 1,
          features: { passwordReset: false },
          limits: { maxEntities: 20, maxDevices: 20 },
        });
      });
  });
  it.each([
    'privacy.html',
    'delete-account.html',
    'delete-account.js',
    'style.css',
  ])('serves %s locally', async (name) => {
    await request(app.getHttpServer())
      .get('/household/' + name)
      .expect(200)
      .expect('Content-Security-Policy', /frame-ancestors 'none'/);
  });
  it('GET /v1/teapot is a teapot', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/teapot')
      .expect(418);
    expect(response.body).toEqual({
      error: { code: 'im_a_teapot', message: "I'm a teapot." },
    });
  });
});
