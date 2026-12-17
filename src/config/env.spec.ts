import { validateEnv } from './env.js';

const url = 'postgres://user:secret-password@localhost:5432/db';

describe('validateEnv', () => {
  it('accepts a valid environment and defaults PORT to 3000', () => {
    expect(validateEnv({ DATABASE_URL: url })).toMatchObject({
      PORT: 3000,
      DATABASE_URL: url,
      ACCOUNT_RATE_LIMIT: 10,
      ENTITY_LIMIT: 5000,
      TRUST_PROXY: false,
    });
  });

  it('parses PORT', () => {
    expect(validateEnv({ DATABASE_URL: url, PORT: '8080' }).PORT).toBe(8080);
  });

  it('requires DATABASE_URL', () => {
    expect(() => validateEnv({})).toThrow('DATABASE_URL is required.');
  });

  it('rejects a non-PostgreSQL URL without echoing it', () => {
    const run = () =>
      validateEnv({ DATABASE_URL: 'mysql://user:secret-password@host/db' });
    expect(run).toThrow('DATABASE_URL must be a URL');
    expect(run).not.toThrow('secret-password');
  });

  it('rejects an invalid PORT', () => {
    expect(() => validateEnv({ DATABASE_URL: url, PORT: 'abc' })).toThrow(
      'PORT must be an integer',
    );
  });

  it('reports every problem at once', () => {
    expect(() => validateEnv({ PORT: '0' })).toThrow(
      /PORT must be[\s\S]*DATABASE_URL is required/,
    );
  });

  it('parses ACCOUNT_RATE_LIMIT and rejects non-positive values', () => {
    expect(
      validateEnv({ DATABASE_URL: url, ACCOUNT_RATE_LIMIT: '25' })
        .ACCOUNT_RATE_LIMIT,
    ).toBe(25);
    expect(() =>
      validateEnv({ DATABASE_URL: url, ACCOUNT_RATE_LIMIT: '0' }),
    ).toThrow('ACCOUNT_RATE_LIMIT must be a positive integer.');
  });

  it('parses ENTITY_LIMIT', () => {
    expect(
      validateEnv({ DATABASE_URL: url, ENTITY_LIMIT: '20' }).ENTITY_LIMIT,
    ).toBe(20);
    expect(() =>
      validateEnv({ DATABASE_URL: url, ENTITY_LIMIT: '-1' }),
    ).toThrow('ENTITY_LIMIT must be a positive integer.');
  });

  it.each([
    ['false', false],
    ['true', true],
    ['1', 1],
    ['10.0.0.1, 10.0.0.2', '10.0.0.1, 10.0.0.2'],
  ])('parses TRUST_PROXY=%s', (value, expected) => {
    expect(
      validateEnv({ DATABASE_URL: url, TRUST_PROXY: value }).TRUST_PROXY,
    ).toBe(expected);
  });

  describe('SMTP_URL and MAIL_FROM', () => {
    const smtp = 'smtps://user:smtp-secret@mail.example.com:465';

    it('are optional', () => {
      const env = validateEnv({ DATABASE_URL: url });
      expect(env.SMTP_URL).toBeUndefined();
      expect(env.MAIL_FROM).toBeUndefined();
    });

    it.each(['', '   '])('treat blank values as unset', (value) => {
      const env = validateEnv({
        DATABASE_URL: url,
        SMTP_URL: value,
        MAIL_FROM: value,
      });
      expect(env.SMTP_URL).toBeUndefined();
    });

    it.each([
      'smtps://user:pass@mail.example.com:465',
      'smtp://mail.example.com:587',
    ])('accept %s', (value) => {
      const env = validateEnv({
        DATABASE_URL: url,
        SMTP_URL: value,
        MAIL_FROM: 'Cardea <noreply@example.com>',
      });
      expect(env.SMTP_URL).toBe(value);
      expect(env.MAIL_FROM).toBe('Cardea <noreply@example.com>');
    });

    it.each([
      ['only SMTP_URL', { SMTP_URL: smtp }],
      ['only MAIL_FROM', { MAIL_FROM: 'noreply@example.com' }],
    ])('must be set together: %s', (_case, extra) => {
      expect(() => validateEnv({ DATABASE_URL: url, ...extra })).toThrow(
        'SMTP_URL and MAIL_FROM must be set together',
      );
    });

    it.each(['https://user:smtp-secret@mail.example.com', 'smtp-secret'])(
      'reject a non-SMTP URL without echoing it',
      (value) => {
        const run = () =>
          validateEnv({
            DATABASE_URL: url,
            SMTP_URL: value,
            MAIL_FROM: 'noreply@example.com',
          });
        expect(run).toThrow('SMTP_URL must be a URL');
        expect(run).not.toThrow('smtp-secret');
      },
    );

    it('rejects a MAIL_FROM that is not an address', () => {
      expect(() =>
        validateEnv({ DATABASE_URL: url, SMTP_URL: smtp, MAIL_FROM: 'Cardea' }),
      ).toThrow('MAIL_FROM must be an email address.');
    });
  });
});

describe('Resource and mail settings', () => {
  it.each([
    'DEVICE_LIMIT',
    'MAX_REQUEST_BYTES',
    'SOCKET_LIMIT',
    'LOCK_TIMEOUT_MS',
    'MAX_EDITS',
    'HASH_CONCURRENCY',
  ])('validates %s', (key) => {
    expect(() => validateEnv({ DATABASE_URL: url, [key]: '0' })).toThrow(key);
  });
  it('requires mail for verification and optional inactivity notices', () => {
    expect(() =>
      validateEnv({ DATABASE_URL: url, EMAIL_VERIFICATION: 'true' }),
    ).toThrow('SMTP_URL');
    expect(() =>
      validateEnv({ DATABASE_URL: url, ACCOUNT_INACTIVITY_DAYS: '365' }),
    ).toThrow('SMTP_URL');
    expect(validateEnv({ DATABASE_URL: url })).toMatchObject({
      ACCOUNT_INACTIVITY_DAYS: 0,
      EMAIL_VERIFICATION: false,
      DEVICE_LIMIT: 20,
    });
  });
});
