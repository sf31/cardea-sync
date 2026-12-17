-- Runs once, when the local database volume is first created.
-- The e2e tests use their own database so they never touch development data.
CREATE DATABASE cardea_sync_test;
