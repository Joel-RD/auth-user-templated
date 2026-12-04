import { describe, expect, it } from 'vitest';
import {
  generateOpaqueToken,
  generateRecoveryCode,
  hashOpaqueToken,
  hashRecoveryCode,
  normalizeRecoveryCode,
  signAccessToken,
  verifyAccessToken,
} from '../../src/lib/token.js';

describe('opaque tokens', () => {
  it('generates unique tokens and stable hashes', () => {
    const first = generateOpaqueToken();
    const second = generateOpaqueToken();

    expect(first).not.toBe(second);
    expect(hashOpaqueToken(first)).toBe(hashOpaqueToken(first));
    expect(hashOpaqueToken(first)).not.toBe(first);
  });

  it('generates readable recovery codes and normalizes them before hashing', () => {
    const code = generateRecoveryCode();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    const normalized = normalizeRecoveryCode(code.toLowerCase().replace(/-/g, ' '));
    expect(normalized).toBe(code.replace(/-/g, ''));
    expect(hashRecoveryCode(code)).toBe(hashRecoveryCode(normalized));
  });
});

describe('access tokens', () => {
  it('signs and verifies a JWT for a user id', async () => {
    const token = await signAccessToken('user_123');
    await expect(verifyAccessToken(token)).resolves.toEqual({ userId: 'user_123' });
  });

  it('rejects an opaque token used as an access token', async () => {
    await expect(verifyAccessToken(generateOpaqueToken())).resolves.toBeNull();
  });
});
