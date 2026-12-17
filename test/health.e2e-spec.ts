import type { NestExpressApplication } from '@nestjs/platform-express';
import pg from 'pg';
import request from 'supertest';
import { PG_POOL } from '../src/database/database.module.js';
import { createTestApp } from './support/app.js';

describe('Health (e2e)', () => {
  describe('with the database available', () => {
    let app: NestExpressApplication;

    beforeAll(async () => {
      app = await createTestApp();
    });

    afterAll(async () => {
      await app.close();
    });

    it('GET /health returns 200', () => {
      return request(app.getHttpServer())
        .get('/health')
        .expect(200)
        .expect({ status: 'ok' });
    });

    it('GET /ready returns 200', () => {
      return request(app.getHttpServer())
        .get('/ready')
        .expect(200)
        .expect({ status: 'ok' });
    });
  });

  describe('with the database unreachable', () => {
    let app: NestExpressApplication;

    beforeAll(async () => {
      // Nothing listens on port 1, so connections are refused at once.
      const pool = new pg.Pool({
        connectionString: 'postgres://nobody:none@127.0.0.1:1/none',
        connectionTimeoutMillis: 1000,
      });
      app = await createTestApp([{ token: PG_POOL, value: pool }]);
    });

    afterAll(async () => {
      await app.close();
    });

    it('GET /health still returns 200', () => {
      return request(app.getHttpServer()).get('/health').expect(200);
    });

    it('returns a sanitized 503 on authenticated requests during an outage', async () => {
      const failed = await request(app.getHttpServer())
        .get('/v1/state')
        .set('Authorization', 'Bearer test')
        .expect(503);
      expect(failed.body.error.code).toBe('service_unavailable');
    });
    it('GET /ready returns 503', async () => {
      const response = await request(app.getHttpServer())
        .get('/ready')
        .expect(503);
      expect(response.body).toEqual({
        error: { code: 'service_unavailable', message: 'Database unavailable' },
      });
    });
  });
});
