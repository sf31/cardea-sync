import { defineConfig } from 'vitest/config';
import { testDatabaseUrl } from './test/support/database-url.js';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
    // The e2e tests share one database, so test files run one at a time.
    fileParallelism: false,
    env: {
      DATABASE_URL: testDatabaseUrl,
      // High enough that only the rate-limit test reaches it.
      ACCOUNT_RATE_LIMIT: '1000',
      MAIL_COOLDOWN_SECONDS: '1',
      EMAIL_VERIFICATION: 'false',
      SMTP_URL: '',
      MAIL_FROM: '',
      ACCOUNT_INACTIVITY_DAYS: '0',
      // Small, so the storage limit test stays quick.
      ENTITY_LIMIT: '20',
    },
  },
});
