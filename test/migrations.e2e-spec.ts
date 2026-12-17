import { readFileSync } from 'node:fs';
import pg from 'pg';
import { runMigrations } from '../src/database/migrate.js';
import { testDatabaseUrl } from './support/database-url.js';

const journal = JSON.parse(
  readFileSync(
    new URL('../drizzle/meta/_journal.json', import.meta.url),
    'utf8',
  ),
) as { entries: unknown[] };

describe('Migrations (e2e)', () => {
  let client: pg.Client;

  beforeAll(async () => {
    client = new pg.Client({ connectionString: testDatabaseUrl });
    await client.connect();
    // Start from an empty test database.
    await client.query('DROP SCHEMA IF EXISTS drizzle CASCADE');
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
  });

  afterAll(async () => {
    await client.end();
  });

  it('apply to an empty database, and again without changes', async () => {
    await runMigrations(testDatabaseUrl);
    await runMigrations(testDatabaseUrl);

    const { rows } = await client.query<{ count: string }>(
      'SELECT count(*) FROM drizzle.__drizzle_migrations',
    );
    expect(Number(rows[0].count)).toBe(journal.entries.length);
  });
});
