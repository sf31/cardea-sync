import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { MAILER, type Mailer, SmtpMailer } from './mailer.js';

@Global()
@Module({
  providers: [
    {
      provide: MAILER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): Mailer | null => {
        const url = config.get('SMTP_URL', { infer: true });
        const from = config.get('MAIL_FROM', { infer: true });
        return url && from ? new SmtpMailer(url, from) : null;
      },
    },
  ],
  exports: [MAILER],
})
export class MailModule {}
