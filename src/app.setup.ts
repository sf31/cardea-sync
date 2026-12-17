import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import type { Env } from './config/env.js';

/**
 * App-level settings shared by `main.ts` and the e2e tests. Must run before
 * the app is initialised.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));
  app.useStaticAssets(join(import.meta.dirname, '../public'), {
    prefix: '/household/',
    index: false,
    setHeaders(res) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      );
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cache-Control', 'no-store');
    },
  });
  // Contract limit (docs/api-v1.md, section 11); Express defaults to 100 KB.
  app.useBodyParser('json', {
    limit: config.get('MAX_REQUEST_BYTES', { infer: true }),
  });
  // Plain WebSockets for live updates (not Socket.IO).
  app.useWebSocketAdapter(new WsAdapter(app));
}
