import { ConfigService } from '@nestjs/config';
import type { Env } from './config/env.js';
import { readFileSync } from 'node:fs';
import { Inject, Injectable } from '@nestjs/common';
import { MAILER, type Mailer } from './mail/mailer.js';

const version: string = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;
/** Version of the sync protocol this server implements. */
export const PROTOCOL_VERSION = 1;

export type ServerInfo = ReturnType<AppService['getInfo']>;
@Injectable()
export class AppService {
  constructor(
    @Inject(MAILER) private readonly mailer: Mailer | null,
    private readonly config: ConfigService<Env, true>,
  ) {}
  getInfo() {
    const c = this.config;
    return {
      protocolVersion: PROTOCOL_VERSION,
      serverVersion: version,
      features: {
        registration: c.get('REGISTRATION_ENABLED', { infer: true }),
        emailVerification: c.get('EMAIL_VERIFICATION', { infer: true }),
        passwordReset: !!this.mailer,
      },
      limits: {
        maxEntities: c.get('ENTITY_LIMIT', { infer: true }),
        maxDevices: c.get('DEVICE_LIMIT', { infer: true }),
        maxEditsPerRequest: c.get('MAX_EDITS', { infer: true }),
        maxRequestBytes: c.get('MAX_REQUEST_BYTES', { infer: true }),
      },
    };
  }
}
