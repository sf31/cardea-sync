import { runMigrations } from '../../src/database/migrate.js';
import { testDatabaseUrl } from './database-url.js';

export async function setup(): Promise<void> {
  await runMigrations(testDatabaseUrl);
}
