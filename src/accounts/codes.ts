import { randomInt } from 'node:crypto';

/**
 * Invitation codes (docs/api-v1.md, section 1): 8 characters from A-Z and
 * 2-9 without I, O, 0 and 1, which are easy to confuse. 32 symbols, so a
 * code carries 40 random bits. They travel in a QR code or link, and no
 * attempt limit protects them, so they stay long.
 */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

export function generateCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Emailed codes for registration, email change and password reset: six
 * digits, easy to type. Expiry and the failed-attempt limit protect them.
 */
export function generateEmailCode(): string {
  return randomInt(1_000_000).toString().padStart(6, '0');
}

/** Codes are matched ignoring case and surrounding spaces. */
export function normalizeCode(input: string): string {
  return input.trim().toUpperCase();
}
