/**
 * The e2e database: the local test database from compose.yaml, or
 * TEST_DATABASE_URL. The tests wipe it, so only the dedicated local database is allowed.
 */
export const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  'postgres://cardea:cardea@127.0.0.1:5432/cardea_sync_test';

const target = new URL(testDatabaseUrl);
if (
  target.pathname !== '/cardea_sync_test' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
  target.search
) {
  throw new Error('The e2e database name must be local cardea_sync_test.');
}
