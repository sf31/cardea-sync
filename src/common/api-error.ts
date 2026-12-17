import { HttpException, HttpStatus } from '@nestjs/common';

/** Stable error codes from the API contract (docs/api-v1.md, section 3). */
export type ApiErrorCode =
  | 'invalid_request'
  | 'invalid_link_code'
  | 'device_limit_reached'
  | 'invalid_verification_code'
  | 'im_a_teapot'
  | 'invalid_reset_code'
  | 'unauthenticated'
  | 'invalid_credentials'
  | 'not_found'
  | 'feature_disabled'
  | 'email_taken'
  | 'account_deleted'
  | 'payload_too_large'
  | 'storage_limit_reached'
  | 'rate_limited'
  | 'service_unavailable'
  | 'internal_error';

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string; details?: string[] };
}

/** An error with a contract code. The global filter renders its body. */
export class ApiError extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: string[],
    readonly retryAfter?: number,
  ) {
    super(message, status);
  }
}

export const unauthenticated = () =>
  new ApiError(
    HttpStatus.UNAUTHORIZED,
    'unauthenticated',
    'Missing, unknown or revoked token.',
  );

export const accountDeleted = () =>
  new ApiError(HttpStatus.GONE, 'account_deleted', 'This account was deleted.');

export const invalidCredentials = () =>
  new ApiError(
    HttpStatus.UNAUTHORIZED,
    'invalid_credentials',
    'Email or password is incorrect.',
  );

export const featureDisabled = (message: string) =>
  new ApiError(HttpStatus.NOT_FOUND, 'feature_disabled', message);
