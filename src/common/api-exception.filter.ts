import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiError, type ApiErrorBody, type ApiErrorCode } from './api-error.js';

const codeByStatus: Partial<Record<number, ApiErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'invalid_request',
  [HttpStatus.UNAUTHORIZED]: 'unauthenticated',
  [HttpStatus.NOT_FOUND]: 'not_found',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'payload_too_large',
  [HttpStatus.TOO_MANY_REQUESTS]: 'rate_limited',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'service_unavailable',
};

const messageByCode: Partial<Record<ApiErrorCode, string>> = {
  invalid_request: 'The request is invalid.',
  not_found: 'Not found.',
  payload_too_large: 'The request is too large.',
  rate_limited: 'Too many requests. Try again later.',
  internal_error: 'Unexpected server error.',
};

/**
 * Renders every error in the contract's format:
 * `{ "error": { "code", "message", "details"? } }`.
 * Unexpected errors are logged without request data.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toResponse(exception);
    if (exception instanceof ApiError && exception.retryAfter)
      response.setHeader('Retry-After', exception.retryAfter);
    response.status(status).json(body);
  }

  private toResponse(exception: unknown): {
    status: number;
    body: ApiErrorBody;
  } {
    if (exception instanceof ApiError) {
      return {
        status: exception.getStatus(),
        body: {
          error: {
            code: exception.code,
            message: exception.message,
            ...(exception.details && { details: exception.details }),
          },
        },
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code =
        codeByStatus[status] ??
        (status >= 500 ? 'internal_error' : 'invalid_request');
      const message =
        status === 503
          ? 'Database unavailable'
          : (messageByCode[code] ?? 'Request failed.');
      return { status, body: { error: { code, message } } };
    }

    // Body parser errors (malformed JSON, oversized body) are not
    // HttpExceptions but carry an HTTP status.
    const parserStatus = bodyParserStatus(exception);
    if (parserStatus) {
      const code =
        parserStatus === HttpStatus.PAYLOAD_TOO_LARGE
          ? 'payload_too_large'
          : 'invalid_request';
      return {
        status: parserStatus,
        body: { error: { code, message: messageByCode[code] as string } },
      };
    }

    if (databaseUnavailable(exception)) {
      this.logger.error('Database unavailable');
      return {
        status: 503,
        body: {
          error: {
            code: 'service_unavailable',
            message: 'Database unavailable.',
          },
        },
      };
    }
    this.logger.error('Unexpected request failure');
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: {
        error: {
          code: 'internal_error',
          message: messageByCode.internal_error as string,
        },
      },
    };
  }
}

function bodyParserStatus(exception: unknown): number | undefined {
  if (
    exception instanceof Error &&
    'type' in exception &&
    'status' in exception &&
    typeof exception.status === 'number' &&
    exception.status >= 400 &&
    exception.status < 500
  ) {
    return exception.status;
  }
  return undefined;
}

function databaseUnavailable(error: unknown): boolean {
  for (let depth = 0; depth < 4 && error instanceof Error; depth++) {
    const code = 'code' in error ? error.code : undefined;
    if (
      typeof code === 'string' &&
      /^(08|57P0[123]|53300|55P03|57014|ECONN|ENOTFOUND|EAI_AGAIN|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)/.test(
        code,
      )
    )
      return true;
    if (
      /^(Connection terminated|timeout exceeded when trying to connect)/i.test(
        error.message,
      )
    )
      return true;
    error = error.cause;
  }
  return false;
}
