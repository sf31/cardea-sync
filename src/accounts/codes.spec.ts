import {
  CODE_ALPHABET,
  generateCode,
  generateEmailCode,
  normalizeCode,
} from './codes.js';

describe('codes', () => {
  it('uses 32 unambiguous symbols', () => {
    expect(CODE_ALPHABET).toHaveLength(32);
    expect(CODE_ALPHABET).not.toMatch(/[IO01]/);
  });

  it('generates 8-character invitation codes from the alphabet, different each time', () => {
    const codes = Array.from({ length: 200 }, generateCode);
    for (const code of codes) {
      expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{8}$/);
    }
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('generates six-digit email codes, keeping leading zeros', () => {
    const codes = Array.from({ length: 200 }, generateEmailCode);
    for (const code of codes) {
      expect(code).toMatch(/^[0-9]{6}$/);
    }
    expect(new Set(codes).size).toBeGreaterThan(190);
  });

  it('normalizes case and surrounding spaces', () => {
    expect(normalizeCode('  m4x7kq2p ')).toBe('M4X7KQ2P');
  });
});
