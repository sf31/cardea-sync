# cardea-sync

Share loyalty cards and one shopping list across devices with
[Cardea](https://cardea.fede.im/). The [mobile app](https://github.com/sf31/cardea)
works offline and offers a hosted sync service. Run this server to host
your household's data yourself.

**[Self-hosting guide](docs/self-hosting.md)** ·
[Configuration](docs/configuration.md) ·
[Backups and recovery](docs/self-hosting.md#backups)

The [deployment example](deploy/) runs one server and PostgreSQL. Enable the
bundled Caddy for automatic HTTPS, or use your own reverse proxy, such as
nginx. In Cardea, select **Settings → Sync → Use my own server**.

All linked devices can edit and delete shared data. Sync has no end-to-end
encryption. The server operator can read the cards and shopping list.

## Architecture

The [mobile app](https://github.com/sf31/cardea/blob/master/docs/household-sync.md)
queues offline edits and handles merges. One NestJS process serializes
edit batches per household in PostgreSQL and broadcasts committed changes
over WebSockets. Reconnecting devices fetch a snapshot. Deletions sync
too, so keep a separate export for recovery.

## Development

Use Node.js 24+, npm and PostgreSQL 18. The root Compose file starts local
development and test databases with fixed credentials on loopback.
For production, use [deploy/](deploy/).

From the repository root, on first setup:

```sh
npm ci
cp .env.example .env
docker compose up -d --wait
npm run build
npm run db:migrate
npm run start:dev
```

The default local endpoint is [http://localhost:3000/v1/info](http://localhost:3000/v1/info).
Use `npm run start:prod` to run the compiled server.

### Database migrations

Edit [the Drizzle schema](src/database/schema.ts), run `npm run db:generate`
and review the generated SQL in [drizzle/](drizzle/). Commit the migration
with the schema change. Rebuild before running `npm run db:migrate`.
The application does not migrate on startup.

### Checks

**End-to-end tests wipe their database.** Use the local `cardea_sync_test`
database. If overriding `TEST_DATABASE_URL`, use a dedicated test database.

```sh
npm run build
npm run lint
npm run format:check
npm test
npm run test:e2e
```

Run `npm run format` to apply formatting.

## Project documentation

- [HTTP and WebSocket API](docs/api-v1.md)
- [Known limitations and planned changes](docs/plan.md)

[Report issues](https://github.com/sf31/cardea-sync/issues) with reproduction
steps. Remove credentials, tokens and household data from logs and screenshots.

## License

[MIT](LICENSE)
