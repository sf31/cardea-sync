import { HttpStatus, StandardSchemaValidationPipe } from '@nestjs/common';
import { ApiError } from './api-error.js';

/**
 * Validates `@Body({ schema })` and other schema-annotated parameters with
 * Zod (Standard Schema) and reports problems as `400 invalid_request`.
 */
export const validationPipe = new StandardSchemaValidationPipe({
  exceptionFactory: (issues) =>
    new ApiError(
      HttpStatus.BAD_REQUEST,
      'invalid_request',
      'The request is invalid.',
      issues.map((issue) => {
        const path = issue.path
          ?.map((p) => (typeof p === 'object' ? p.key : p))
          .join('.');
        return path ? `${path}: ${issue.message}` : issue.message;
      }),
    ),
});
