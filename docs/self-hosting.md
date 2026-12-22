# Self-hosting cardea-sync

[Setup](#setup) · [Configuration](configuration.md) · [Upgrades](#upgrades) · [Backups](#backups) · [Restore](#restore) · [Reverse proxy](#option-b-your-own-reverse-proxy) · [Without Docker](#running-without-docker)

Use [deploy/](../deploy/). Root Compose starts development databases
with fixed credentials.

- **Open registration by default.** Restrict private deployments during setup.
- Single instance only. Live updates and rate limits are process-local.
- Require HTTPS/WSS. Exclude credentials, client addresses and personal
  data from server, proxy, database and mail logs.

## Setup

The server speaks plain HTTP, and the app accepts only HTTPS. Choose what
handles HTTPS:

| | [Option A: bundled Caddy](#option-a-bundled-caddy) | [Option B: your own reverse proxy](#option-b-your-own-reverse-proxy) |
| --- | --- | --- |
| Choose it when | Nothing else uses ports 80 and 443 | nginx or another proxy already runs on the host |
| Certificates | Automatic | Managed by you |
| In `deploy/.env` | `COMPOSE_PROFILES=caddy` and `DOMAIN` | `HTTP_PORT`, if 3000 is taken |

Both start the same way. Point your domain's DNS at the host, then:

```sh
git clone https://github.com/sf31/cardea-sync.git
cd cardea-sync/deploy
install -m 600 .env.example .env
openssl rand -hex 32
```

Set `POSTGRES_PASSWORD` in `deploy/.env` to the generated value. For public
access, enable [email verification](configuration.md#accounts-and-email)
first. Run Compose from `deploy/`, and substitute your domain below.

### Option A: bundled Caddy

1. Open TCP ports 80 and 443 in your firewall.
2. In `deploy/.env`, uncomment both lines and set your domain:

   ```dotenv
   COMPOSE_PROFILES=caddy
   DOMAIN=sync.example.com
   ```

3. Start everything. Caddy obtains and renews the certificate.

   ```sh
   docker compose up -d --build
   ```

Continue with [Check the server](#check-the-server).

### Option B: your own reverse proxy

These steps assume nginx installed directly on the host, not in Docker.

1. In `deploy/.env`, leave `COMPOSE_PROFILES` and `DOMAIN` commented out. If
   port 3000 is taken, choose another:

   ```dotenv
   HTTP_PORT=8085
   ```

2. Start the server and check that it answers locally:

   ```sh
   docker compose up -d --build
   curl -fsS http://127.0.0.1:8085/ready
   ```

3. Copy [nginx.conf.example](../deploy/nginx.conf.example) into your nginx
   configuration. Set your domain and port in the copy. On Debian and Ubuntu:

   ```sh
   sudo cp nginx.conf.example /etc/nginx/sites-available/cardea-sync
   sudoedit /etc/nginx/sites-available/cardea-sync
   sudo ln -s /etc/nginx/sites-available/cardea-sync /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```

   Elsewhere, `/etc/nginx/conf.d/cardea-sync.conf` is the usual place.

4. Add HTTPS the way you do for your other sites. With Certbot and its nginx
   plugin:

   ```sh
   sudo certbot --nginx -d sync.example.com
   ```

For any other proxy: forward to `http://127.0.0.1:HTTP_PORT`, pass WebSocket
upgrades on `/v1/live`, and set `X-Forwarded-For` to the client address,
replacing any value the client sent. If a CDN or another proxy sits in front
of yours, append to `X-Forwarded-For` instead (`$proxy_add_x_forwarded_for` in
nginx) and set [`TRUST_PROXY`](configuration.md#deployment-and-database) to the
number of proxies. A wrong count allows IP spoofing.

### Check the server

```sh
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

**Caddy is now opt-in.** If your installation uses the bundled Caddy and
`deploy/.env` has no `COMPOSE_PROFILES` line, add `COMPOSE_PROFILES=caddy`
before upgrading. The server now also uses port 3000 on `127.0.0.1`. Set
`HTTP_PORT` if that port is taken.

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

## Switching from Caddy to your own proxy

Removing `COMPOSE_PROFILES` from `deploy/.env` does not stop a running Caddy.
Stop it, which frees ports 80 and 443, then follow
[Option B](#option-b-your-own-reverse-proxy):

```sh
docker compose --profile caddy rm -sf caddy
```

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
