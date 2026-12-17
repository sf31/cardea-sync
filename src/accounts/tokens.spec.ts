import { generateToken, hashToken } from './tokens.js';

describe('tokens', () => {
  it('generates distinct 32-byte base64url tokens', () => {
    const token = generateToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(generateToken()).not.toBe(token);
  });

  it('hashes tokens with SHA-256, deterministically', () => {
    const token = generateToken();
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).toBe(hashToken(token));
  });
});
