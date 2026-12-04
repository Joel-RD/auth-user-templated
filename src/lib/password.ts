import { hash, verify } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';

const HASH_OPTIONS = {
  // Argon2id (the @node-rs/argon2 enum is a const enum, incompatible with isolatedModules).
  algorithm: 2,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
} as const;

export async function hashPassword(password: string): Promise<string> {
  return hash(password, HASH_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummyHashPromise: Promise<string> | undefined;

/**
 * Performs a real Argon2 verification for unknown accounts so response timing
 * does not reveal whether an email exists.
 */
export async function verifyAgainstDummyPassword(password: string): Promise<void> {
  dummyHashPromise ??= hashPassword(randomBytes(32).toString('hex'));
  const dummyHash = await dummyHashPromise;
  await verifyPassword(dummyHash, password);
}
