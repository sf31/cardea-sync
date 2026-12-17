import { z } from 'zod';

// PostgreSQL text and jsonb cannot represent NUL or unpaired surrogates.
export const textField = z
  .string()
  .refine(
    (value) => !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value),
    'Invalid Unicode text.',
  );
export const uuidField = z.uuid().toLowerCase();
