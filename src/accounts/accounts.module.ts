import { Maintenance } from './maintenance.js';
import { Budgets } from './rate-limit.js';
import { Passwords } from './password.js';
import { Notices } from './notices.js';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Env } from '../config/env.js';
import { AccountsController } from './accounts.controller.js';
import { AccountsService } from './accounts.service.js';
import { AuthGuard } from './auth.guard.js';
import { DeviceLinksController } from './device-links.controller.js';
import { DeviceLinksService } from './device-links.service.js';
import { PasswordResetController } from './password-reset.controller.js';
import { PasswordResetService } from './password-reset.service.js';
import { rateLimitOptions } from './rate-limit.js';
import { SessionsController } from './sessions.controller.js';
import { TokenVerifier } from './token-verifier.js';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        rateLimitOptions(config.get('ACCOUNT_RATE_LIMIT', { infer: true })),
    }),
  ],
  controllers: [
    AccountsController,
    SessionsController,
    DeviceLinksController,
    PasswordResetController,
  ],
  providers: [
    Maintenance,
    Passwords,
    Notices,
    Budgets,
    AccountsService,
    AuthGuard,
    TokenVerifier,
    DeviceLinksService,
    PasswordResetService,
  ],
  exports: [Budgets, AuthGuard, TokenVerifier],
})
export class AccountsModule {}
