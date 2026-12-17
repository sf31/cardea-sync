# Self-hosting cardea-sync

[Setup](#setup) · [Configuration](configuration.md) · [Upgrades](#upgrades) · [Backups](#backups) · [Restore](#restore) · [Reverse proxy](#using-another-reverse-proxy) · [Without Docker](#running-without-docker)

Use [deploy/](../deploy/). Root Compose starts development databases
with fixed credentials.

- **Open registration by default.** Restrict private deployments during setup.
- Single instance only. Live updates and rate limits are process-local.
- Require HTTPS/WSS. Exclude credentials, client addresses and personal
  data from server, proxy, database and mail logs.

## Setup

Point DNS at Caddy and expose TCP 80/443.

```sh
git clone https://github.com/sf31/cardea-sync.git
cd cardea-sync/deploy
install -m 600 .env.example .env
openssl rand -hex 32
```

Set `DOMAIN` and `POSTGRES_PASSWORD` in `deploy/.env`. For public access,
enable [email verification](configuration.md#accounts-and-email) first.
Run Compose from `deploy/`. Substitute your domain below.

```sh
docker compose up -d --build
docker compose ps -a
curl -fsS https://sync.example.com/ready
curl -fsS https://sync.example.com/v1/info
```

Expect `migrate` exit 0. Diagnose with `docker compose logs migrate server`.
Probes cover process health (`/health`), PostgreSQL (`/ready`) and
[capabilities](api-v1.md#4-server-info) (`/v1/info`).

Register at **Settings → Sync → Use my own server** with your HTTPS URL.
For private hosting set `REGISTRATION_ENABLED=false`, run `docker compose up -d`
and verify `/v1/info` before lifting restrictions. Invite via **Add a device**.

Before public access, verify WSS, forwarded IPs, mail and [recovery](#restore).
Check `/household/privacy.html` against your contact details, providers, logs
and retention. Test `/household/delete-account.html` with a disposable
account and confirm all devices disconnect.

## Upgrades

Check [compatibility](api-v1.md#12-versioning). Stop on failure.

```sh
./backup.sh
git pull --ff-only
docker compose up -d --build
docker compose ps -a
docker compose logs migrate
curl -fsS https://sync.example.com/ready
```

Compose migrates before startup. Preserve the volume if migrations fail.
Early builds may require separate migration. Test email confirmation and reset.

## Backups

Schedule [backup.sh](../deploy/backup.sh) nightly with Docker access and
monitor failures. It checks gzip integrity and retains dumps in
`deploy/backups/` for `KEEP_DAYS` (default 14). Dumps contain email addresses,
password hashes and household data. Encrypt off-site copies, keep keys
separate and use independent retention. Back up `.env` separately.
Regularly test an off-site dump.

## Restore

**Keep phones offline.** A restore can overwrite newer phone data and
reactivate revoked sessions, old passwords, deleted accounts and used
invitations. [V1 cannot reliably detect restores](plan.md).

For an incident, block clients, run `docker compose stop server`, preserve
the original database for rollback and have users export newer data offline.

### Test a dump

Dumps drop database objects. Test only trusted dumps in an isolated project.
Use Bash and substitute your dump filename in both examples.

```bash
set -euo pipefail
dump=backups/cardea-sync-2026-12-17-0330.sql.gz
gzip -t "$dump"
project="cardea-restore-$(openssl rand -hex 6)"
echo "$project"
docker compose -p "$project" up -d --wait postgres
gzip -dc "$dump" | docker compose -p "$project" exec -T postgres \
  psql -X -U cardea -d cardea_sync -1 -v ON_ERROR_STOP=1 -f -
```

Verify schema and household counts. Discard partial restores. Confirm the
printed project name before removing the test project and its private volume.

### Return to service

Use a fresh replacement host with client access blocked. Prepare `deploy/.env`,
copy the verified dump into `deploy/backups/` and confirm the default project
contains no household data. Run from `deploy/`.

```bash
set -euo pipefail
dump=backups/cardea-sync-2026-12-17-0330.sql.gz
gzip -t "$dump"
docker compose up -d --wait postgres
gzip -dc "$dump" | docker compose exec -T postgres \
  psql -X -U cardea -d cardea_sync -1 -v ON_ERROR_STOP=1 -f -
```

Reconcile later account deletions, credential changes, revoked sessions,
invitations and newer phone data. **Keep the service closed if access
rights are uncertain.** Run `docker compose up -d --build` behind access
restrictions. Check migrations, logs and readiness before switching traffic.
Coordinate reconnection with households.

## Using another reverse proxy

Terminate HTTPS upstream of private `server:3000`. Forward `/v1/live`
upgrades, sanitize `X-Forwarded-For` and match `TRUST_PROXY` to actual
hops to prevent IP spoofing.

## Running without Docker

Use Node.js 24+, npm, dedicated PostgreSQL database and role (tested on
18), [environment settings](configuration.md) and HTTPS proxy.
Run from the repository root.

```sh
npm ci
npm run build
npm run db:migrate
npm run start:prod
```

Supervise the process. Stop it and back up the database before upgrades.
