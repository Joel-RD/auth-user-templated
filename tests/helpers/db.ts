import type { User } from '@prisma/client';
import { hashPassword } from '../../src/lib/password.js';
import { prisma } from '../../src/lib/prisma.js';

export const DEFAULT_TEST_PASSWORD = 'Correct-Horse-Battery-Staple-9';

export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "AuditLog", "RecoveryCode", "TwoFactorChallenge", "EmailToken", "RefreshToken", "RateLimitBucket", "User" RESTART IDENTITY CASCADE',
  );
}

export async function createUser(options: {
  email?: string;
  password?: string;
  verified?: boolean;
  twoFactorEnabled?: boolean;
  twoFactorSecret?: string | null;
} = {}): Promise<{ user: User; password: string }> {
  const email = options.email ?? `user-${crypto.randomUUID()}@example.com`;
  const password = options.password ?? DEFAULT_TEST_PASSWORD;
  const verified = options.verified ?? true;

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(password),
      status: verified ? 'ACTIVE' : 'UNVERIFIED',
      emailVerifiedAt: verified ? new Date() : null,
      twoFactorEnabled: options.twoFactorEnabled ?? false,
      twoFactorSecret: options.twoFactorSecret ?? null,
    },
  });

  return { user, password };
}
