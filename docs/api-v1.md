# Cardea Sync API v1

[Server info](#4-server-info) · [Accounts](#5-accounts-and-sessions) · [Password reset](#6-password-reset) · [Devices](#7-devices-and-invitations) · [Sync](#9-sync) · [Live updates](#10-live-updates) · [Limits](#11-limits)

## 1. Conventions

- Production uses HTTPS and WSS. Send UTF-8 `application/json`. A 204 has no body.
- Require listed request fields unless optional. Reject extras and wrong types
  without coercion. See [edit validation](#9-sync). Ignore unknown response fields.
- Strings use well-formed Unicode excluding U+0000. Count UTF-16 code units.
  Revisions and Unix timestamps (milliseconds) are integers from 0 to 9007199254740991.
- Entity, device and edit IDs use hyphenated UUIDs. Normalize to lowercase
  before comparison, storage and output. Clients generate UUIDv4 entity
  and edit IDs offline.
- Trim and lowercase email (max 254). Preserve passwords exactly (8–128).
  Trim device names (1–80).
- Codes are single-use, purpose-specific strings. Ignore case and surrounding
  spaces. Preserve leading zeros.

| Code | Format | Expires |
| --- | --- | --- |
| Registration, email change, password reset | Six digits | 30 minutes or five incorrect attempts |
| [Device invitation](#7-devices-and-invitations) | Eight characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` | 15 minutes |

Repeat the email request to resend within [mail limits](#11-limits).
Only a newly issued code supersedes the previous one.

## 2. Authentication

**Auth** requires `Authorization: Bearer <token>` even on WebSocket upgrade.
Registration, login and invitation claims return a session.

```json
{ "token": "<opaque token>", "deviceId": "c7087669-e385-494a-b1d3-68defcf054a4" }
```

Secure the token and keep it out of URLs. The server stores its hash.
`deviceId` is public. Each linked installation has equal access until
logout, revocation or 12 months of inactivity.

## 3. Errors

Branch on `error.code`. The developer message can change. Validation
may add `error.details` (string array).

```json
{ "error": { "code": "invalid_credentials", "message": "Email or password is incorrect." } }
```

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid_request` | Invalid JSON, fields or envelope |
| 400 | `invalid_verification_code` | Registration or email change failed code validation |
| 400 | `invalid_reset_code` | Reset code failed validation |
| 400 | `invalid_link_code` | Invalid, consumed or expired invitation |
| 401 | `invalid_credentials` | Wrong credentials or password confirmation. Keep any existing session |
| 401 | `unauthenticated` | Missing, unknown, expired or revoked session |
| 404 | `feature_disabled` | Operation unavailable on this server |
| 404 | `not_found` | Unknown route or unlinked device |
| 409 | `email_taken` | Email already registered |
| 409 | `device_limit_reached` | Free a session before adding a device |
| 410 | `account_deleted` | Account deleted. Stop sync and inform the user |
| 413 | `payload_too_large` | Body or edit count exceeds the advertised limit |
| 418 | `im_a_teapot` | Teapot endpoint only |
| 429 | `rate_limited` | Wait the number of seconds in `Retry-After` |
| 500 | `internal_error` | Unexpected failure |
| 503 | `service_unavailable` | Temporary outage. Pause and retry with backoff |

Authenticated routes may return 401 or 410. After timeout or server failure,
a single-use operation may have succeeded. Retry edits with unchanged IDs.

## 4. Server info

### `GET /v1/info`

Public, 200. Example with email enabled.

```json
{
  "protocolVersion": 1,
  "serverVersion": "0.2.0",
  "features": {
    "registration": true,
    "emailVerification": true,
    "passwordReset": true
  },
  "limits": {
    "maxEntities": 5000,
    "maxDevices": 20,
    "maxEditsPerRequest": 500,
    "maxRequestBytes": 1048576
  }
}
```

Registration controls new accounts only. Hosted registration requires
verification. Without SMTP, verification and reset are disabled.

Public `GET /v1/teapot` always returns 418 ([RFC 2324](https://www.rfc-editor.org/rfc/rfc2324)). Even if coffee is on your shopping list.

## 5. Accounts and sessions

Tables list JSON request fields. A dash means no body.

| Public route | Fields | Success |
| --- | --- | --- |
| `POST /v1/accounts` with verification | `email` | 202 `{"expiresAt":1765480000000}` |
| `POST /v1/accounts/confirm` | `email`, `code`, `password`, `deviceName` | 201 session |
| `POST /v1/accounts` without verification | `email`, `password`, `deviceName` | 201 session |
| `POST /v1/sessions` | `email`, `password`, `deviceName` | 200 session |

- Disabled registration blocks both registration routes (404). Confirmation
  also requires verification.
- With verification, send a code and store its hash. Defer credentials,
  account and device creation. For registered addresses, keep identical
  limits and response, issue no code and email sign-in/reset guidance.
  Restart for address corrections.
- Check the email code before hashing the password (400 `invalid_verification_code`
  on failure). Atomically recheck uniqueness, consume the code, create the
  household and sign in. Private servers skipping verification expose
  duplicates via 409 `email_taken`.
- Unknown email and wrong password both give 401 `invalid_credentials`.
  At capacity, login and invitation claims return 409 `device_limit_reached`.
  Free a slot or use password reset if enabled.

| Auth route | Fields | Effect |
| --- | --- | --- |
| `DELETE /v1/sessions/current` | — | 204. Revoke caller and close its sockets |
| `PUT /v1/account/password` | `currentPassword`, `newPassword`, optional `disconnectOthers` (default `true`) | 204. Keep caller. Always invalidate invitations and recovery codes |
| `PUT /v1/account/email` | `email`, `password` | 204 immediately or 202 with `expiresAt` while verifying the new address |
| `POST /v1/account/email/confirm` | `email`, `code` | 204 or 400 `invalid_verification_code` |
| `DELETE /v1/account` | `password` | 204. Atomically delete account data and close sockets |

Keep the old email until confirmation. Both change paths enforce uniqueness
(409 `email_taken`), invalidate recovery codes and preserve sessions and data.
After deletion retain only active token hashes for 180 days (410, then 401).

With SMTP, notify the previous address after password changes, resets,
email changes and deletion. Include the event, time and recovery steps
(reset password or contact operator after email change). Delivery failure
never rolls back success. Logins and invitations send no notice.

## 6. Password reset

Both routes are public and require `features.passwordReset`.

| Route | Fields | Result |
| --- | --- | --- |
| `POST /v1/password-reset` | `email` | Empty 202 and identical cooldown for all addresses. Send only to registered accounts |
| `POST /v1/password-reset/confirm` | `email`, `code`, `newPassword` | 204 or 400 `invalid_reset_code` |

Reset invalidates all sessions, invitations, recovery and email-change
codes. Close sockets and sign in again with the new password.

## 7. Devices and invitations

| Auth route | Fields | Result |
| --- | --- | --- |
| `GET /v1/devices` | — | 200 active sessions in creation order |
| `PATCH /v1/devices/current` | `name` | 204. Rename caller |
| `DELETE /v1/devices/{id}` | `password` | 204. Revoke another device. Unknown ID 404, caller ID 400 |
| `DELETE /v1/devices/others` | `password` | 204. Revoke all other sessions and outstanding invitations |
| `POST /v1/device-links` | `password` | 201 `{"code":"M4X7KQ2P","expiresAt":1765480000000}` |

Match `id` to session `deviceId`. Update activity at most daily.
Exclude tokens, IPs and hardware identifiers. Close revoked sockets after commit.

```json
{
  "devices": [{
    "id": "c7087669-e385-494a-b1d3-68defcf054a4",
    "name": "Kitchen tablet",
    "createdAt": 1765400000000,
    "lastActiveAt": 1765480000000
  }]
}
```

For QR and sharing, percent-encode the base URL (omit `/v1`) and code.
Confirm the destination before claiming.

```text
cardea-sync://link?server=https%3A%2F%2Fsync.example.com&code=M4X7KQ2P
```

Public `POST /v1/device-links/claim` takes `code` and `deviceName`.
Atomically consume the invitation and return 200 with a session.
Failures (400 `invalid_link_code`, 409 `device_limit_reached`) preserve valid invitations.

## 8. Data model

A card or item has an `id` and every field of its type. Preferences, card
usage counts and local bookkeeping stay on the device.

| Type | Field | Required value |
| --- | --- | --- |
| Both | `name` | String, 1–200 characters, at least one non-whitespace character |
| Card | `barcode` | String, 1–4096 characters, preserve exactly including leading zeros |
| Card | `barcodeFormat` | One case-sensitive format below |
| Card | `color` | Integer ARGB, 0–4294967295 |
| Item | `completedAt` | Timestamp for completed, `null` for still needed |

Use these identifiers instead of scanner library numbers.

`code128`, `code39`, `code93`, `codabar`, `ean13`, `ean8`, `upcA`, `upcE`,
`itf14`, `itf2of5`, `itf2of5WithChecksum`, `qrCode`, `dataMatrix`, `pdf417`, `aztec`,
`maxiCode`, `microQrCode`, `dataBar`, `dataBarExpanded`, `dataBarLimited`,
`unknown`. Use `unknown` when the scanner cannot name the format.

## 9. Sync

### `GET /v1/state` (auth)

Return 200 with a consistent snapshot. Empty collections are empty arrays.
A new account starts at revision 0. Deleted entities are absent.

```json
{
  "revision": 57,
  "cards": [
    {
      "id": "c7087669-e385-494a-b1d3-68defcf054a5",
      "name": "Coop",
      "barcode": "2900012345678",
      "barcodeFormat": "ean13",
      "color": 4280391411
    }
  ],
  "items": [
    { "id": "0d6f1c0e-2c1b-4b6f-8f0a-0d2a7b9b1c33", "name": "Milk", "completedAt": null }
  ]
}
```

### `POST /v1/edits` (auth)

Send batches in order within [advertised limits](#4-server-info).
Count UTF-8 bytes of the complete JSON body including the envelope.

Each edit requires `editId`, `entity` (`card` or `item`), `id` and `op`.
IDs are scoped by account and entity type. For `set`, supply nonempty
`fields` (all on creation, changed fields on update). Omit `fields` for `delete`.

Example at a two-entity limit.

```json
{
  "edits": [
    {
      "editId": "5b3c3c39-8a39-4a8f-9a49-9f9b7e2f8a10",
      "entity": "item",
      "id": "0d6f1c0e-2c1b-4b6f-8f0a-0d2a7b9b1c33",
      "op": "set",
      "fields": { "completedAt": 1765479000000 }
    },
    {
      "editId": "a8f5e0a2-3f64-4a8e-b9d6-2a8f4f1f5c77",
      "entity": "item",
      "id": "bc13730f-905f-4547-bf5d-13eceab660fe",
      "op": "set",
      "fields": { "name": "Bread", "completedAt": null }
    },
    {
      "editId": "c1ff93f1-6711-4746-8a2c-f5797135b88a",
      "entity": "card",
      "id": "c7087669-e385-494a-b1d3-68defcf054a5",
      "op": "delete"
    }
  ]
}
```

200 returns ordered outcomes and the resulting revision. A later deletion
frees space only for subsequent creations.

```json
{
  "results": [
    { "editId": "5b3c3c39-8a39-4a8f-9a49-9f9b7e2f8a10", "status": "applied" },
    {
      "editId": "a8f5e0a2-3f64-4a8e-b9d6-2a8f4f1f5c77",
      "status": "rejected",
      "error": { "code": "storage_limit_reached", "message": "Household limit reached." }
    },
    { "editId": "c1ff93f1-6711-4746-8a2c-f5797135b88a", "status": "applied" }
  ],
  "revision": 58
}
```

- **Batch failure** — malformed envelope or missing/invalid `editId` (400),
  excessive size or count (413). Apply nothing.
- **`applied`** — serialize per account. Different fields combine. Last
  processed write wins per field regardless of client clocks. Advance
  revision once per batch with newly applied edits.
- **`ignored`** — deletion permanently blocks that ID, even before creation.
  Remove local copies. Ignore subsequent deletions with fresh edit IDs.
- **`rejected`** — invalid entity, ID, operation or fields (`invalid_request`)
  or creation beyond capacity (`storage_limit_reached`). Continue processing.
  Warn users and preserve rejected and dependent work outside automatic
  retries. Continue unrelated sync.
- **Retries** — each account-wide `editId` identifies one immutable operation.
  Reuse it after uncertain delivery. For 30 days after processing, duplicates
  (even within a batch) return the original result and current revision.
  Later retries may reapply. Use fresh edit IDs for corrections or retries
  after freeing space. Resubmit refused creations in full.

### First sync

Fetch state first. Only the registering device may automatically seed a
new, empty revision-zero household. Decide separately for cards and items.
Persist [merge and import decisions](https://github.com/sf31/cardea/blob/master/docs/household-sync.md#first-sync)
and IDs before upload. Reuse IDs on retry. Restoring deleted records requires fresh
entity IDs. Never delete household data based on backup omissions.
Merges and imports are client-side.

## 10. Live updates

### `GET /v1/live` (auth, WebSocket)

Open a foreground WebSocket. Use protocol ping/pong only from clients.
Buffer changes during setup. The first message confirms subscription.

```json
{ "type": "ready", "revision": 57 }
```

After commit, broadcast one `changed` per new revision to all household
sessions including the writer. Send only each entity’s final state
(complete `upsert` or `delete` by ID). Rollbacks and unchanged revisions
emit nothing. For the batch above:

```json
{
  "type": "changed",
  "revision": 58,
  "changes": [
    {
      "entity": "item",
      "op": "upsert",
      "data": {
        "id": "0d6f1c0e-2c1b-4b6f-8f0a-0d2a7b9b1c33",
        "name": "Milk",
        "completedAt": 1765479000000
      }
    },
    { "entity": "card", "op": "delete", "id": "c7087669-e385-494a-b1d3-68defcf054a5" }
  ]
}
```

| Close code | Client action |
| --- | --- |
| 4401 | Missing, unknown, expired or revoked session. Stop sync and sign in again |
| 4410 | Account deleted. Stop sync and notify the user |
| 4429 | Connection limit reached. Close redundant connections and back off |
| Other close or network failure | Keep the session, pause sync and reconnect with backoff while open |

### Client consistency rules

1. Save each local change and queued edit atomically. Serialize sync cycles.
   Keep local editing available.
2. On foreground or reconnect, wait for `ready` and buffer events.
   Except on [first sync](#first-sync), upload pending edits before fetching
   a snapshot. Atomically install state and revision, reapply pending edits
   and preserve rejected work. Accept lower snapshot revisions too.
   [V1 cannot identify restores](self-hosting.md#restore).
3. Drain events in order. Skip installed or older revisions. Apply the next
   atomically, preserving local work. On gaps or failure, buffer and refetch
   state. There is no replay or timestamp query.
4. HTTP acknowledgements retire matching edits only. Never advance installed
   revision from HTTP edit responses. Keep accepted edits visible until
   state covers the response revision. If events arrive first, reconcile
   local changes on acknowledgement.
5. On disconnect discard buffered events, show offline status and queue
   locally. Close in background. Unlink, expiry, revocation and deletion
   clear sync metadata but preserve local data. Rejoining restarts first sync.

## 11. Limits

Enforce all [advertised limits](#4-server-info). Count cards and items
together, including completed items and excluding deletions.
Defaults cover [accounts](configuration.md#accounts-and-email),
[sync](configuration.md#sync-limits) and [rates](configuration.md#rate-and-resource-limits).

## 12. Versioning

Use the path and `protocolVersion`. `serverVersion` is diagnostic.
Keep v1 additive and available while supported clients need it.
Breaking changes require `/v2`.

Early v1 builds used incompatible account, barcode and live formats.

- Earlier servers sent eight-character email codes. Current clients require
  six digits. Invitation codes are unchanged.
- Older servers may reject `maxiCode`, `microQrCode`, `dataBar`,
  `dataBarExpanded`, `dataBarLimited` and `unknown` with `invalid_request`.
