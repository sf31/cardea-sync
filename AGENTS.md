# Cardea Sync Agent Instructions

These instructions apply to the entire repository.

## Project

- cardea-sync is the optional sync server for the Cardea app: a household
  account syncs loyalty cards and the shopping list across devices.
- The server must stay self-hostable: anyone should be able to run it with
  NestJS, Node.js and PostgreSQL, without a specific provider.
- Privacy is a core goal: do not add telemetry, analytics, tracking, or
  third-party monitoring services.
- Never log user content (cards, list items), passwords, tokens, or request
  bodies. Logs carry only what operating the server needs.
- [README.md](README.md#architecture) explains what the server does and how;
  read it first.
- The project follows [docs/plan.md](docs/plan.md): read it before starting a
  task, and update it when a phase is done or a decision changes. Keep the
  README in step when the design changes.
- [docs/api-v1.md](docs/api-v1.md) is the API contract shared with the Cardea
  app. Change the contract first, keep server behaviour and contract in step,
  and never make a breaking change within the same protocol version.

## Implementation

- Prefer the simplest reliable solution that satisfies the current requirement.
- Avoid unnecessary abstractions, speculative flexibility, and assumptions
  about future features.
- Follow the official NestJS documentation for architecture and best practices.
  Prefer official NestJS, Node.js and TypeScript sources over third-party
  guidance.

## NestJS

- This project's NestJS version is likely newer than what you remember. Check
  the current documentation before relying on memory:
  https://docs.nestjs.com/llms.txt indexes every chapter, and each chapter is
  plain Markdown at its URL plus `.md`.
- Nest has first-party packages for many needs (configuration, validation,
  authentication, rate limiting, health checks, WebSockets, databases). Check
  them before writing your own or reaching for another library; any new
  package still needs explicit user approval (see Dependencies).
- Request validation uses Zod with the global `StandardSchemaValidationPipe`
  and `@Body({ schema })`. Use `z.strictObject` for request bodies: the
  contract rejects unknown fields.
- Errors follow the contract's format: throw `ApiError` (`src/common/`) with a
  code from the contract; the global filter renders every response.
- Authenticated endpoints use `AuthGuard` and read the device with
  `@Session()`; `TokenVerifier` checks tokens for both HTTP and WebSocket.
- Add new endpoints that the contract rate-limits to the shared
  `ThrottlerGuard` budget.
- Announce changes that open live connections must hear about through
  `LiveEvents`, after the database transaction commits.
- Send email through the `MAILER` provider (`src/mail/`); it is `null` when
  SMTP is not configured. Never log email addresses, codes, or SMTP error
  messages (they can contain addresses); log only error codes.
- The project is ESM only: relative imports end in `.js`, and `__dirname` does
  not exist (use `import.meta.dirname`).
- `src/main.ts` creates the app and listens on `PORT` (3000 by default);
  `src/app.module.ts` is the root module that imports the feature modules.
- Tests run on Vitest: unit tests sit beside the code as `*.spec.ts`, e2e tests
  live in `test/` as `*.e2e-spec.ts`. Mocks use `vi.fn()`, not `jest.fn()`.
  When a task says how to test, follow it; otherwise cover the behaviour you
  change with focused tests rather than broad e2e suites.
- `.claude/skills/` holds the official NestJS agent skills (`@nestjs/skills`
  0.1.4), edited to remove NestJS Observe. Do not refresh them with
  `npx @nestjs/skills add`, which would restore that content.
- Stop servers you start by their PID, never with a broad `pkill` pattern.

## Dependencies

- Do not add or install a new third-party package without explicit user
  approval.
- Do not modify `package.json` or `package-lock.json` dependencies without
  explicit user approval, including when removing, upgrading, or resolving
  dependencies.
- Use Node.js/NestJS built-ins or packages already present in the project
  first.
- If a new package would provide a meaningful benefit, stop before changing
  dependencies and explain why it is worthwhile and what benefit it provides.

## Git

- Read-only Git inspection is allowed, such as `git status`, `git diff`, `git
  log`, and `git show`.
- Do not run Git commands that write or alter repository state. The user alone
  performs commits, merges, rebases, resets, reverts, branch or tag changes,
  staging, pushes, pulls, remote changes, and any other destructive or
  state-changing Git operation.

## Delivery Tooling

- Do not assume a Git provider, CI/CD service, or other third-party delivery
  tool is available.
- Keep the codebase and its documentation agnostic to hosting, CI/CD, pipeline,
  testing, and release providers. The user owns the choice and operation of
  those tools and final release processes.

## Sensitive Data

- Never commit or hardcode credentials, secrets, tokens, signing material, or
  environment-specific sensitive values. Configuration comes from environment
  variables; `.env` files are never committed.
- If sensitive data is discovered, stop immediately and report it without
  reproducing or exposing the value.

## Verification

- After code changes, run `npm run build`, `npm run lint`,
  `npm run format:check`, `npm test`, and `npm run test:e2e`, and resolve any
  introduced issues. `npm run format` applies Prettier.
- `npm run test:e2e` needs the local PostgreSQL: start it with
  `docker compose up -d --wait` if it is not running. The e2e tests wipe the
  `cardea_sync_test` database; never point them at another database.
- Schema changes go in `src/database/schema.ts`; generate the migration with
  `npm run db:generate` and keep the generated SQL in `drizzle/`. Never edit a
  migration that has been committed; add a new one.
- `.dockerignore` is an allowlist: a new file the image build needs must be
  added there. When changing the `Dockerfile`, `deploy/`, configuration, or
  the upgrade and backup steps, keep `docs/self-hosting.md` in step, and check
  the image with `docker build -t cardea-sync .`.
- Report checks that fail or cannot be run; do not claim validation that was not
  performed.

## Task Workflow

- Before each implementation task, explain the proposed scope, approach, and
  validation, then wait for the user's explicit agreement.
- Do not modify application code for that task before agreement is given.
- Do not create commits. At the end of each completed task, suggest one semantic
  commit message.
