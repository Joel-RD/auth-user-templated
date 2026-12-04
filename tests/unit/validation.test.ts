import { describe, expect, it } from 'vitest';
import { loginSchema, registerSchema } from '../../src/modules/auth/auth.schemas.js';

describe('Zod auth schemas', () => {
  it('normalizes emails to lowercase and trims whitespace', () => {
    const parsed = registerSchema.parse({
      email: '  Person@Example.COM ',
      password: 'Correct-Horse-Battery-Staple-9',
    });

    expect(parsed.email).toBe('person@example.com');
  });

  it('rejects passwords shorter than 12 characters', () => {
    const result = registerSchema.safeParse({
      email: 'person@example.com',
      password: 'short',
    });

    expect(result.success).toBe(false);
  });

  it('rejects malformed emails', () => {
    const result = loginSchema.safeParse({ email: 'not-an-email', password: 'whatever' });
    expect(result.success).toBe(false);
  });
});
