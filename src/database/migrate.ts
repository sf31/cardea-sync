import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// `drizzle/` sits at the repository root, two levels above both
// `src/database/` and `dist/database/`.
const migrationsFolder = fileURLToPath(
  new URL('../../drizzle', import.meta.url),
);

/** Applies pending migrations from `drizzle/`. Safe to run repeatedly. */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 5000,
  });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
  } finally {
    await pool.end();
  }
}
