// Release step: applies database migrations, then exits.
// Run with `npm run db:migrate` (after `npm run build`).
import { validateEnv } from './config/env.js';
import { runMigrations } from './database/migrate.js';

const { DATABASE_URL } = validateEnv(process.env);
await runMigrations(DATABASE_URL);
console.log('Migrations applied.');
