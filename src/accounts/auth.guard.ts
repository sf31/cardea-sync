import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { accountDeleted, unauthenticated } from '../common/api-error.js';
import { type DeviceSession, TokenVerifier } from './token-verifier.js';

export type { DeviceSession } from './token-verifier.js';

type AuthenticatedRequest = Request & { session?: DeviceSession };

/**
 * Requires `Authorization: Bearer <token>`. Answers `401 unauthenticated` for
 * missing, unknown or revoked tokens, and `410 account_deleted` for tokens of
 * an account deleted in the last 180 days.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly tokens: TokenVerifier) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const check = await this.tokens.verifyHeader(request.headers.authorization);
    if (check.status === 'account_deleted') {
      throw accountDeleted();
    }
    if (check.status === 'unknown') {
      throw unauthenticated();
    }
    request.session = check.session;
    return true;
  }
}

/** The session set by `AuthGuard`. */
export const Session = createParamDecorator(
  (_data: unknown, context: ExecutionContext): DeviceSession => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    return request.session as DeviceSession;
  },
);
