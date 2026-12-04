import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  currentTimeStep,
  generateTotp,
  generateTotpSecret,
  verifyTotp,
} from '../../src/lib/totp.js';

describe('TOTP', () => {
  it('generates a base32 secret that decodes to 20 bytes', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(base32Decode(secret)).toHaveLength(20);
  });

  it('accepts RFC 6238 SHA-1 test vectors', () => {
    // RFC 6238 Appendix B, SHA-1, 8 digits.
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(generateTotp(secret, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(generateTotp(secret, Math.floor(1111111109 / 30), 8)).toBe('07081804');
  });

  it('verifies the current code and rejects unrelated ones', () => {
    const secret = generateTotpSecret();
    const step = currentTimeStep();
    const code = generateTotp(secret, step);

    expect(verifyTotp(secret, code)).toMatchObject({ valid: true, step });
    expect(verifyTotp(secret, '000000', { now: step * 30_000 })).toEqual({ valid: false });
  });

  it('accepts adjacent steps within the window and rejects farther ones', () => {
    const secret = generateTotpSecret();
    const nowStep = currentTimeStep();

    expect(verifyTotp(secret, generateTotp(secret, nowStep - 1))).toMatchObject({ valid: true });
    expect(verifyTotp(secret, generateTotp(secret, nowStep + 1))).toMatchObject({ valid: true });
    expect(verifyTotp(secret, generateTotp(secret, nowStep - 2))).toEqual({ valid: false });
  });
});
