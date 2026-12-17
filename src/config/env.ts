const defaults = {
  MAX_REQUEST_BYTES: 1048576,
  MAX_EDITS: 500,
  DEVICE_LIMIT: 20,
  SOCKET_LIMIT: 2,
  REGISTRATION_RATE_LIMIT: 5,
  MAIL_RATE_LIMIT: 5,
  MAIL_COOLDOWN_SECONDS: 60,
  EDIT_RATE_LIMIT: 60,
  STATE_RATE_LIMIT: 20,
  HASH_CONCURRENCY: 2,
  CONNECTION_TIMEOUT_MS: 5000,
  QUERY_TIMEOUT_MS: 15000,
  LOCK_TIMEOUT_MS: 5000,
};
type Limits = Record<keyof typeof defaults, number>;
export interface Env extends Limits {
  REGISTRATION_ENABLED: boolean;
  EMAIL_VERIFICATION: boolean;
  ACCOUNT_INACTIVITY_DAYS: number;

  PORT: number;
  DATABASE_URL: string;
  /** Requests per minute per IP on account and session endpoints. */
  ACCOUNT_RATE_LIMIT: number;
  /** Cards and items per account, excluding deleted ones. */
  ENTITY_LIMIT: number;
  /** Express "trust proxy" setting: false, true, a hop count, or addresses. */
  TRUST_PROXY: boolean | number | string;
  /**
   * SMTP server for codes and account notices. Without it, email
   * verification, password reset and notices are disabled.
   */
  SMTP_URL?: string;
  /** Sender address of all account emails, set together with SMTP_URL. */
  MAIL_FROM?: string;
}

/**
 * Validates the environment at startup. Error messages name the variable but
 * never echo its value, because DATABASE_URL and SMTP_URL contain passwords.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const errors: string[] = [];

  const port = parsePort(raw.PORT, errors);
  const accountRateLimit = parsePositiveInt(
    'ACCOUNT_RATE_LIMIT',
    raw.ACCOUNT_RATE_LIMIT,
    10,
    errors,
  );
  const entityLimit = parsePositiveInt(
    'ENTITY_LIMIT',
    raw.ENTITY_LIMIT,
    5000,
    errors,
  );
  const trustProxy = parseTrustProxy(raw.TRUST_PROXY);

  const databaseUrl = raw.DATABASE_URL;
  if (typeof databaseUrl !== 'string' || databaseUrl.trim() === '') {
    errors.push('DATABASE_URL is required.');
  } else if (!isPostgresUrl(databaseUrl)) {
    errors.push(
      'DATABASE_URL must be a URL starting with postgres:// or postgresql://.',
    );
  }

  const smtpUrl = optionalString(raw.SMTP_URL);
  const mailFrom = optionalString(raw.MAIL_FROM);
  if ((smtpUrl === undefined) !== (mailFrom === undefined)) {
    errors.push(
      'SMTP_URL and MAIL_FROM must be set together, or both left unset.',
    );
  }
  if (smtpUrl !== undefined && !isSmtpUrl(smtpUrl)) {
    errors.push('SMTP_URL must be a URL starting with smtp:// or smtps://.');
  }
  if (mailFrom !== undefined && !mailFrom.includes('@')) {
    errors.push('MAIL_FROM must be an email address.');
  }

  const limits = {} as Limits;
  for (const key of Object.keys(defaults) as (keyof Limits)[]) {
    limits[key] = parsePositiveInt(key, raw[key], defaults[key], errors);
  }
  function flag(key: string, fallback: boolean) {
    const value = raw[key];
    if (value === undefined || value === '') return fallback;
    if (value !== 'true' && value !== 'false')
      errors.push(key + ' must be true or false.');
    return value === 'true';
  }
  const registration = flag('REGISTRATION_ENABLED', true);
  const verification = flag('EMAIL_VERIFICATION', !!smtpUrl);
  const inactivity = Number(raw.ACCOUNT_INACTIVITY_DAYS || 0);
  if (
    !Number.isSafeInteger(inactivity) ||
    (inactivity !== 0 && inactivity <= 30) ||
    inactivity > 365000
  )
    errors.push('Invalid ACCOUNT_INACTIVITY_DAYS.');
  if ((verification || inactivity) && !smtpUrl)
    errors.push('Email verification and inactivity notices require SMTP_URL.');
  if (errors.length > 0) {
    throw new Error(
      `Invalid configuration:\n${errors.map((e) => `- ${e}`).join('\n')}`,
    );
  }

  return {
    ...limits,
    REGISTRATION_ENABLED: registration,
    EMAIL_VERIFICATION: verification,
    ACCOUNT_INACTIVITY_DAYS: inactivity,
    PORT: port,
    DATABASE_URL: databaseUrl as string,
    ACCOUNT_RATE_LIMIT: accountRateLimit,
    ENTITY_LIMIT: entityLimit,
    TRUST_PROXY: trustProxy,
    SMTP_URL: smtpUrl,
    MAIL_FROM: mailFrom,
  };
}

function parsePositiveInt(
  name: string,
  value: unknown,
  fallback: number,
  errors: string[],
): number {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 2147483647) {
    errors.push(`${name} must be a positive integer.`);
  }
  return parsed;
}

function parseTrustProxy(value: unknown): boolean | number | string {
  if (typeof value !== 'string' || value === '' || value === 'false') {
    return false;
  }
  if (value === 'true') {
    return true;
  }
  if (/^\d+$/.test(value)) {
    return Number(value);
  }
  // Comma-separated addresses or subnets, as Express accepts them.
  return value;
}

function parsePort(value: unknown, errors: string[]): number {
  if (value === undefined || value === '') {
    return 3000;
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push('PORT must be an integer between 1 and 65535.');
  }
  return port;
}

function isPostgresUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'postgres:' || protocol === 'postgresql:';
  } catch {
    return false;
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : undefined;
}

function isSmtpUrl(value: string): boolean {
  try {
    const { protocol, hostname } = new URL(value);
    return (protocol === 'smtp:' || protocol === 'smtps:') && hostname !== '';
  } catch {
    return false;
  }
}
