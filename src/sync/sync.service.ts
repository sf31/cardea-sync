import { lockSession } from '../accounts/transactions.js';
import type { DeviceSession } from '../accounts/token-verifier.js';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, count, eq, inArray, lt, sql } from 'drizzle-orm';
import { accountDeleted, ApiError } from '../common/api-error.js';
import type { Env } from '../config/env.js';
import {
  DATABASE,
  type Database,
  type Transaction,
} from '../database/database.module.js';
import { LiveEvents } from '../live/live-events.js';
import {
  accounts,
  cards,
  deletedEntities,
  items,
  processedEdits,
} from '../database/schema.js';
import {
  type CardFields,
  type ItemFields,
  missingFields,
  parseEdit,
  type RawEdit,
} from './edits.js';

export type Change =
  | { op: 'delete'; entity: 'item' | 'card'; id: string }
  | {
      op: 'upsert';
      entity: 'item' | 'card';
      data: { id: string } & (CardFields | ItemFields);
    };

export type EditOutcome =
  | { status: 'applied' | 'ignored' }
  | {
      status: 'rejected';
      error: {
        code: 'invalid_request' | 'storage_limit_reached';
        message: string;
      };
    };
export type EditResult = { editId: string } & EditOutcome;

export interface PushResult {
  results: EditResult[];
  revision: number;
}

export interface State {
  revision: number;
  cards: ({ id: string } & CardFields)[];
  items: ({ id: string } & ItemFields)[];
}

const tables = { card: cards, item: items } as const;

@Injectable()
export class SyncService {
  private readonly entityLimit: number;
  private readonly maxEdits: number;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly events: LiveEvents,
    config: ConfigService<Env, true>,
  ) {
    this.maxEdits = config.get('MAX_EDITS', { infer: true });
    this.entityLimit = config.get('ENTITY_LIMIT', { infer: true });
  }

  /** The account's whole state, read as one consistent snapshot. */
  async getState(accountId: string): Promise<State> {
    return this.db.transaction(
      async (tx) => {
        const [account] = await tx
          .select({ revision: accounts.revision })
          .from(accounts)
          .where(eq(accounts.id, accountId));
        if (!account) {
          throw accountDeleted();
        }
        const cardRows = await tx
          .select({
            id: cards.id,
            name: cards.name,
            barcode: cards.barcode,
            barcodeFormat: cards.barcodeFormat,
            color: cards.color,
          })
          .from(cards)
          .where(eq(cards.accountId, accountId))
          .orderBy(asc(cards.id));
        const itemRows = await tx
          .select({
            id: items.id,
            name: items.name,
            completedAt: items.completedAt,
          })
          .from(items)
          .where(eq(items.accountId, accountId))
          .orderBy(asc(items.id));
        return { revision: account.revision, cards: cardRows, items: itemRows };
      },
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /**
   * Applies edits in order. Requests for one account run one at a time (the
   * account row is locked), so the last edit received wins.
   */
  async pushEdits(
    session: DeviceSession,
    edits: RawEdit[],
  ): Promise<PushResult> {
    const { accountId } = session;
    if (edits.length > this.maxEdits) {
      throw new ApiError(
        HttpStatus.PAYLOAD_TOO_LARGE,
        'payload_too_large',
        `At most ${this.maxEdits} edits per request.`,
      );
    }

    const { result, changes } = await this.db.transaction(async (tx) => {
      const account = await lockSession(tx, session);
      // Retry records are only needed for a short time.
      await tx
        .delete(processedEdits)
        .where(
          and(
            eq(processedEdits.accountId, accountId),
            lt(processedEdits.processedAt, sql`now() - interval '30 days'`),
          ),
        );

      const known = await this.processedOutcomes(
        tx,
        accountId,
        edits.map((edit) => edit.editId),
      );

      const changes = new Map<string, Change>();
      const capacity = {
        remaining: this.entityLimit - (await this.countEntities(tx, accountId)),
      };
      const results: EditResult[] = [];
      for (const raw of edits) {
        let outcome = known.get(raw.editId);
        if (!outcome) {
          outcome = await this.applyEdit(tx, accountId, raw, capacity, changes);
          known.set(raw.editId, outcome);
          await tx
            .insert(processedEdits)
            .values({ accountId, editId: raw.editId, result: outcome });
        }
        results.push({ editId: raw.editId, ...outcome });
      }

      let revision = account.revision;
      if (changes.size) {
        revision += 1;
        await tx
          .update(accounts)
          .set({ revision })
          .where(eq(accounts.id, accountId));
      }
      return { result: { results, revision }, changes: [...changes.values()] };
    });

    // Only publish committed changes.
    if (changes.length) {
      this.events.stateChanged(accountId, result.revision, changes);
    }
    return result;
  }

  /** The account's current revision, or undefined if it no longer exists. */
  async getRevision(accountId: string): Promise<number | undefined> {
    const [account] = await this.db
      .select({ revision: accounts.revision })
      .from(accounts)
      .where(eq(accounts.id, accountId));
    return account?.revision;
  }

  private async applyEdit(
    tx: Transaction,
    accountId: string,
    raw: RawEdit,
    capacity: { remaining: number },
    changes: Map<string, Change>,
  ): Promise<EditOutcome> {
    const edit = parseEdit(raw);
    if (typeof edit === 'string') return rejected(edit);
    const { entity, id } = edit;
    const key = entity + ':' + id;
    const [deleted] = await tx
      .select({ id: deletedEntities.id })
      .from(deletedEntities)
      .where(
        and(
          eq(deletedEntities.accountId, accountId),
          eq(deletedEntities.entity, entity),
          eq(deletedEntities.id, id),
        ),
      );
    if (deleted) return { status: 'ignored' };
    const table = tables[entity];
    const where = and(eq(table.accountId, accountId), eq(table.id, id));
    if (edit.op === 'delete') {
      const removed = await tx
        .delete(table)
        .where(where)
        .returning({ id: table.id });
      capacity.remaining += removed.length;
      await tx.insert(deletedEntities).values({ accountId, entity, id });
      changes.set(key, { op: 'delete', entity, id });
      return { status: 'applied' };
    }
    const [updated] = await tx
      .update(table)
      .set(edit.fields)
      .where(where)
      .returning();
    let row = updated;
    if (!updated) {
      const missing = missingFields(entity, edit.fields);
      if (missing.length)
        return rejected(
          'A new ' + entity + ' needs: ' + missing.join(', ') + '.',
        );
      if (capacity.remaining <= 0)
        return {
          status: 'rejected',
          error: {
            code: 'storage_limit_reached',
            message: 'Household limit reached.',
          },
        };
      capacity.remaining--;
      const fields = edit.fields;
      const inserted =
        edit.entity === 'card'
          ? await tx
              .insert(cards)
              .values({ accountId, id, ...(fields as CardFields) })
              .returning()
          : await tx
              .insert(items)
              .values({ accountId, id, ...(fields as ItemFields) })
              .returning();
      row = inserted[0];
    }
    const { accountId: _account, ...data } = row;
    changes.set(key, { op: 'upsert', entity, data });
    return { status: 'applied' };
  }

  private async processedOutcomes(
    tx: Transaction,
    accountId: string,
    editIds: string[],
  ): Promise<Map<string, EditOutcome>> {
    if (editIds.length === 0) {
      return new Map();
    }
    const rows = await tx
      .select({ editId: processedEdits.editId, result: processedEdits.result })
      .from(processedEdits)
      .where(
        and(
          eq(processedEdits.accountId, accountId),
          inArray(processedEdits.editId, editIds),
        ),
      );
    return new Map(rows.map((row) => [row.editId, row.result as EditOutcome]));
  }

  private async countEntities(
    tx: Transaction,
    accountId: string,
  ): Promise<number> {
    const [cardCount] = await tx
      .select({ n: count() })
      .from(cards)
      .where(eq(cards.accountId, accountId));
    const [itemCount] = await tx
      .select({ n: count() })
      .from(items)
      .where(eq(items.accountId, accountId));
    return cardCount.n + itemCount.n;
  }
}

function rejected(message: string): EditOutcome {
  return { status: 'rejected', error: { code: 'invalid_request', message } };
}
