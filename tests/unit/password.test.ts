import { describe, expect, it } from 'vitest';
import {
  hashPassword,
  verifyAgainstDummyPassword,
  verifyPassword,
} from '../../src/lib/password.js';

describe('password hashing', () => {
  it('hashes with argon2id and verifies the original password', async () => {
    const hash = await hashPassword('Correct-Horse-Battery-Staple-9');

    expect(hash).toMatch(/^\$argon2id\$/);
    await expect(verifyPassword(hash, 'Correct-Horse-Battery-Staple-9')).resolves.toBe(true);
    await expect(verifyPassword(hash, 'wrong-password')).resolves.toBe(false);
  });

  it('returns false for malformed hashes instead of throwing', async () => {
    await expect(verifyPassword('not-a-hash', 'whatever')).resolves.toBe(false);
  });

  it('runs a dummy verification for unknown accounts', async () => {
    await expect(verifyAgainstDummyPassword('anything')).resolves.toBeUndefined();
  });
});
