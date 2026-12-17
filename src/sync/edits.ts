import { z } from 'zod';

import { barcodeFormats } from '../common/barcode-formats.js';
import { textField, uuidField } from '../common/fields.js';

// Edit and entity rules from docs/api-v1.md, sections 8 and 9.

const name = textField.min(1).max(200).regex(/\S/);

const cardFields = z.strictObject({
  name,
  barcode: textField.min(1).max(4096),
  barcodeFormat: z.enum(barcodeFormats),
  color: z.int().min(0).max(4_294_967_295),
});

const itemFields = z.strictObject({
  name,
  completedAt: z.int().min(0).nullable(),
});

export type CardFields = z.infer<typeof cardFields>;
export type ItemFields = z.infer<typeof itemFields>;
export type EntityType = 'card' | 'item';

export const ENTITY_FIELDS: Record<EntityType, readonly string[]> = {
  card: cardFields.keyof().options,
  item: itemFields.keyof().options,
};

const editId = uuidField;
const id = uuidField;

const nonEmpty = <T extends z.ZodType<object>>(schema: T) =>
  schema.refine((fields) => Object.keys(fields).length > 0, {
    message: 'fields must not be empty',
  });

const editSchemas = {
  card: {
    set: z.strictObject({
      editId,
      entity: z.literal('card'),
      id,
      op: z.literal('set'),
      fields: nonEmpty(cardFields.partial()),
    }),
    delete: z.strictObject({
      editId,
      entity: z.literal('card'),
      id,
      op: z.literal('delete'),
    }),
  },
  item: {
    set: z.strictObject({
      editId,
      entity: z.literal('item'),
      id,
      op: z.literal('set'),
      fields: nonEmpty(itemFields.partial()),
    }),
    delete: z.strictObject({
      editId,
      entity: z.literal('item'),
      id,
      op: z.literal('delete'),
    }),
  },
};

export type Edit =
  | z.infer<typeof editSchemas.card.set>
  | z.infer<typeof editSchemas.card.delete>
  | z.infer<typeof editSchemas.item.set>
  | z.infer<typeof editSchemas.item.delete>;

/**
 * The request envelope. Each edit only needs a valid `editId` here, so that
 * one malformed edit is rejected on its own instead of failing the request.
 * The configured batch limit is checked separately, because it answers 413.
 */
export const pushEditsSchema = z.strictObject({
  edits: z.array(z.looseObject({ editId })),
});
export type PushEdits = z.infer<typeof pushEditsSchema>;
export type RawEdit = PushEdits['edits'][number];

/** Validates one edit; returns the edit, or a message explaining the problem. */
export function parseEdit(raw: RawEdit): Edit | string {
  const { entity, op } = raw;
  if (entity !== 'card' && entity !== 'item') {
    return 'entity must be "card" or "item".';
  }
  if (op !== 'set' && op !== 'delete') {
    return 'op must be "set" or "delete".';
  }
  const result = editSchemas[entity][op].safeParse(raw);
  if (result.success) {
    return result.data;
  }
  // The result is retained in JSONB. Never persist user-supplied keys or values.
  const issue = result.error.issues[0];
  const path = issue.path.join('.');
  const detail =
    issue.code === 'unrecognized_keys' ? 'Unexpected fields.' : issue.message;
  return path ? path + ': ' + detail : detail;
}

/** The fields a first `set` is missing to create the entity. */
export function missingFields(entity: EntityType, fields: object): string[] {
  return ENTITY_FIELDS[entity].filter((field) => !(field in fields));
}
