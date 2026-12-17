import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { testDatabaseUrl } from './database-url.js';

interface Override {
  token: string | symbol;
  value: unknown;
}

/** Builds the full app as `main.ts` does, with optional provider overrides. */
export async function createTestApp(
  overrides: Override[] = [],
): Promise<NestExpressApplication> {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const { token, value } of overrides) {
    builder = builder.overrideProvider(token).useValue(value);
  }
  const app = (
    await builder.compile()
  ).createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  return app;
}

/** Empties every table, keeping the schema. */
export async function resetDatabase(): Promise<void> {
  const client = new pg.Client({ connectionString: testDatabaseUrl });
  await client.connect();
  try {
    await client.query(
      'TRUNCATE registrations,email_changes, accounts, device_tokens, deleted_account_tokens, cards, items, deleted_entities, processed_edits, device_links, password_resets CASCADE',
    );
  } finally {
    await client.end();
  }
}

/** Runs one query on the test database. */
export async function query<T extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: testDatabaseUrl });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}
