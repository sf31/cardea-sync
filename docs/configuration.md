# Server configuration

[Compose setup](self-hosting.md#setup) · [Reverse proxy](self-hosting.md#option-b-your-own-reverse-proxy) · [Without Docker](self-hosting.md#running-without-docker)

The [deployment example](../deploy/compose.yaml) reads `deploy/.env`.
Run `docker compose up -d` from `deploy/` after changes. For a standalone
server, use environment variables or a private `.env` in the working directory.
[Startup validation](../src/config/env.ts) rejects missing required values
and invalid settings.

## Deployment and database

| Variable | Default | Purpose |
| --- | --- | --- |
| `COMPOSE_PROFILES` | Unset | Compose only. Set to `caddy` to start the bundled Caddy. |
| `DOMAIN` | Required with Caddy | Public hostname for Caddy, without a scheme or path |
| `HTTP_PORT` | `3000` | Compose only. Port on `127.0.0.1` for your own reverse proxy |
| `POSTGRES_PASSWORD` | Required by Compose | Initial database password. Use a random alphanumeric value. |
| `DATABASE_URL` | Required by server | PostgreSQL URL, e.g. `postgres://user:password@host:5432/database` |
| `PORT` | `3000` | HTTP listener without Compose. With Compose, use `HTTP_PORT`. |
| `TRUST_PROXY` | `false`, or `1` with Compose | Trusted proxy hops or comma-separated addresses/subnets |
| `CONNECTION_TIMEOUT_MS` | `5000` | Database connection timeout |
| `QUERY_TIMEOUT_MS` | `15000` | Statement timeout |
| `LOCK_TIMEOUT_MS` | `5000` | Lock timeout |

Compose builds `DATABASE_URL` from `POSTGRES_PASSWORD` and keeps port 3000
inside the container. Overriding those two settings requires changing the
Compose configuration, with Caddy and the health check aligned with the
listener. Changing the password in `.env` alone does not rotate an existing
PostgreSQL role's password.

## Accounts and email

| Variable | Default | Purpose |
| --- | --- | --- |
| `REGISTRATION_ENABLED` | `true` | Allow new households. Closing registration preserves sign-in and invitations. |
| `SMTP_URL` | Unset | Outgoing mail transport |
| `MAIL_FROM` | Unset | Sender address |
| `EMAIL_VERIFICATION` | Enabled with SMTP | Verify registration and email changes |
| `ACCOUNT_INACTIVITY_DAYS` | `0` | Automatic deletion disabled. Accepts 31–365000 days with SMTP. |
| `DEVICE_LIMIT` | `20` | Active sessions per household |
| `SOCKET_LIMIT` | `2` | Live connections per session |

Set both mail variables or neither. Without SMTP, registration needs no email
confirmation and password reset and account notices are unavailable.
A household at the device limit with no accessible session could be locked out.

For public registration, require verification explicitly so missing SMTP
configuration prevents startup.

```dotenv
SMTP_URL=smtps://user:password@mail.example.com:465
MAIL_FROM=Cardea <noreply@example.com>
EMAIL_VERIFICATION=true
```

Use implicit TLS (`smtps://`, typically 465) or STARTTLS (`smtp://`, typically
587). Percent-encode special characters in credentials. Test delivery to a
mailbox you control before inviting users. Delivery errors omit sensitive
details.

Automatic deletion requires both the configured period of inactivity and
at least 30 days since SMTP accepted the warning.
Signing in or using a valid session cancels the warning. Daily maintenance
also removes expired codes, sessions and processed edit records.

## Sync limits

| Variable | Default | Purpose |
| --- | --- | --- |
| `ENTITY_LIMIT` | `5000` | Cards and shopping items combined per household, excluding deleted entries |
| `MAX_REQUEST_BYTES` | `1048576` | JSON request body size in bytes |
| `MAX_EDITS` | `500` | Edits per upload |

## Rate and resource limits

| Variable | Default | Budget |
| --- | --- | --- |
| `ACCOUNT_RATE_LIMIT` | `10` | Shared requests per minute per IP across accounts, sessions, devices, invitations and password recovery |
| `REGISTRATION_RATE_LIMIT` | `5` | Registration requests per hour per IP |
| `MAIL_RATE_LIMIT` | `5` | Code emails per hour per address |
| `MAIL_COOLDOWN_SECONDS` | `60` | Minimum seconds between code emails to one address |
| `EDIT_RATE_LIMIT` | `60` | Uploads per minute per session |
| `STATE_RATE_LIMIT` | `20` | Full downloads per minute per session |
| `HASH_CONCURRENCY` | `2` | Concurrent password operations |

Budget about 128 MiB per active password operation. Up to ten additional
requests per slot can queue for ten seconds. Excess requests or timeouts
receive HTTP 503 with `Retry-After`.
