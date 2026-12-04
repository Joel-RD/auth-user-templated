import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '../../src/lib/crypto.js';

describe('TOTP secret encryption', () => {
  it('round-trips a secret with AES-256-GCM', () => {
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    const encrypted = encryptSecret(secret);

    expect(encrypted).not.toContain(secret);
    expect(encrypted.startsWith('v1.')).toBe(true);
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it('uses a fresh IV for every encryption', () => {
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    expect(encryptSecret(secret)).not.toBe(encryptSecret(secret));
  });

  it('rejects tampered ciphertext', () => {
    const encrypted = encryptSecret('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
    const parts = encrypted.split('.');
    const ciphertext = parts[3]!;
    parts[3] = (ciphertext[0] === 'A' ? 'B' : 'A') + ciphertext.slice(1);

    expect(() => decryptSecret(parts.join('.'))).toThrow();
  });

  it('rejects malformed payloads', () => {
    expect(() => decryptSecret('v1.invalid')).toThrow('Malformed encrypted secret');
  });
});
