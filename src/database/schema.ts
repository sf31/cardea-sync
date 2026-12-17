// Drizzle table definitions. `npm run db:generate` turns changes here into
// SQL migrations in `drizzle/`.
import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { BarcodeFormat } from '../common/barcode-formats.js';

/** A household account. Emails are stored trimmed and lowercased. */
export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  lastActiveAt: timestamp('last_active_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  warnedAt: timestamp('warned_at', { withTimezone: true }),
  /** Increments once per batch that applies edits. */
  revision: bigint('revision', { mode: 'number' }).notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** One row per signed-in device. Only the SHA-256 hash of a token is stored. */
export const deviceTokens = pgTable(
  'device_tokens',
  {
    id: uuid('id').defaultRandom().notNull().unique(),
    name: text('name').notNull(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    tokenHash: text('token_hash').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('device_tokens_account_id_idx').on(table.accountId)],
);

/**
 * Token hashes of deleted accounts, kept for 180 days so their devices get
 * "account deleted" instead of "unauthenticated". Nothing personal is kept.
 */
export const deletedAccountTokens = pgTable(
  'deleted_account_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    deletedAt: timestamp('deleted_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('deleted_account_tokens_deleted_at_idx').on(table.deletedAt),
  ],
);

/** Single-use codes behind the "add a device" QR. Only hashes are stored. */
export const deviceLinks = pgTable(
  'device_links',
  {
    codeHash: text('code_hash').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('device_links_expires_at_idx').on(table.expiresAt)],
);

/**
 * The current password reset code of an account, at most one. Only its hash
 * is stored; wrong attempts are counted so the code can be locked.
 */
export const passwordResets = pgTable(
  'password_resets',
  {
    accountId: uuid('account_id')
      .primaryKey()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    failedAttempts: integer('failed_attempts').notNull().default(0),
  },
  (table) => [index('password_resets_expires_at_idx').on(table.expiresAt)],
);

const accountId = () =>
  uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' });

/** Loyalty cards, keyed by account and the ID the app assigns. */
export const cards = pgTable(
  'cards',
  {
    accountId: accountId(),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    barcode: text('barcode').notNull(),
    barcodeFormat: text('barcode_format').$type<BarcodeFormat>().notNull(),
    /** ARGB as an unsigned 32-bit value, which needs more than `integer`. */
    color: bigint('color', { mode: 'number' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.id] })],
);

/** Shopping list items, keyed by account and the ID the app assigns. */
export const items = pgTable(
  'items',
  {
    accountId: accountId(),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    /** Epoch milliseconds; null while still to buy. */
    completedAt: bigint('completed_at', { mode: 'number' }),
  },
  (table) => [primaryKey({ columns: [table.accountId, table.id] })],
);

/** IDs deleted from an account, kept for its life so they never come back. */
export const deletedEntities = pgTable(
  'deleted_entities',
  {
    accountId: accountId(),
    entity: text('entity').notNull(),
    id: uuid('id').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.entity, table.id] }),
  ],
);

/** Results of recent edits, so a retried edit is never applied twice. */
export const processedEdits = pgTable(
  'processed_edits',
  {
    accountId: accountId(),
    editId: uuid('edit_id').notNull(),
    result: jsonb('result').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.editId] }),
    index('processed_edits_processed_at_idx').on(table.processedAt),
  ],
);

export const registrations = pgTable('registrations', {
  email: text('email').primaryKey(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  failedAttempts: integer('failed_attempts').notNull().default(0),
});

export const emailChanges = pgTable('email_changes', {
  accountId: accountId().primaryKey(),
  email: text('email').notNull(),
  codeHash: text('code_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  failedAttempts: integer('failed_attempts').notNull().default(0),
});
