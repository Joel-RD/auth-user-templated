import type { User } from '@prisma/client';
import { env } from '../../config/env.js';
import { decryptSecret, encryptSecret } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import {
  generateRecoveryCode,
  hashOpaqueToken,
  hashRecoveryCode,
} from '../../lib/token.js';
import { buildOtpAuthUri, generateTotpSecret, verifyTotp } from '../../lib/totp.js';
import { audit } from '../security/audit.service.js';
import type { RequestMeta } from '../auth/session.service.js';

const RECOVERY_CODE_COUNT = 10;

export interface TwoFactorEnrollment {
  secret: string;
  otpauthUri: string;
}

export async function enrollTwoFactor(user: User): Promise<TwoFactorEnrollment> {
  if (user.twoFactorEnabled) {
    throw new AppError(409, 'TWO_FACTOR_ALREADY_ENABLED', 'Two-factor authentication is already enabled');
  }

  const secret = generateTotpSecret();
  await prisma.user.update({
    where: { id: user.id },
    data: {
      twoFactorSecret: encryptSecret(secret),
      twoFactorEnabled: false,
      twoFactorLastUsedStep: null,
    },
  });

  return {
    secret,
    otpauthUri: buildOtpAuthUri({
      secret,
      accountName: user.email,
      issuer: env.TWO_FACTOR_ISSUER,
    }),
  };
}

async function generateRecoveryCodes(userId: string): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => generateRecoveryCode());
  const now = new Date();

  await prisma.$transaction([
    prisma.recoveryCode.deleteMany({ where: { userId } }),
    prisma.recoveryCode.createMany({
      data: codes.map((code) => ({
        userId,
        codeHash: hashRecoveryCode(code),
        createdAt: now,
      })),
    }),
  ]);

  return codes;
}

export async function confirmTwoFactor(user: User, code: string): Promise<string[]> {
  if (user.twoFactorEnabled) {
    throw new AppError(409, 'TWO_FACTOR_ALREADY_ENABLED', 'Two-factor authentication is already enabled');
  }
  if (!user.twoFactorSecret) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENROLLED', 'Start two-factor enrollment first');
  }

  const secret = decryptSecret(user.twoFactorSecret);
  const result = verifyTotp(secret, code);

  if (!result.valid || result.step === undefined) {
    throw new AppError(401, 'INVALID_2FA_CODE', 'Invalid two-factor code');
  }

  const claimed = await prisma.user.updateMany({
    where: {
      id: user.id,
      OR: [
        { twoFactorLastUsedStep: null },
        { twoFactorLastUsedStep: { lt: result.step } },
      ],
    },
    data: {
      twoFactorEnabled: true,
      twoFactorLastUsedStep: result.step,
      failedAttempts: 0,
      lockoutLevel: 0,
      lockedUntil: null,
    },
  });

  if (claimed.count !== 1) {
    throw new AppError(401, 'INVALID_2FA_CODE', 'Invalid two-factor code');
  }

  const recoveryCodes = await generateRecoveryCodes(user.id);
  await audit('2fa_enrolled', { userId: user.id });
  return recoveryCodes;
}

interface ConsumedSecondFactor {
  valid: boolean;
  usedRecoveryCode: boolean;
}

async function consumeSecondFactor(user: User, code: string): Promise<ConsumedSecondFactor> {
  const normalized = code.trim();

  if (user.twoFactorSecret) {
    try {
      const result = verifyTotp(decryptSecret(user.twoFactorSecret), normalized);
      if (result.valid && result.step !== undefined) {
        const claimed = await prisma.user.updateMany({
          where: {
            id: user.id,
            OR: [
              { twoFactorLastUsedStep: null },
              { twoFactorLastUsedStep: { lt: result.step } },
            ],
          },
          data: { twoFactorLastUsedStep: result.step },
        });
        if (claimed.count === 1) return { valid: true, usedRecoveryCode: false };
      }
    } catch (error) {
      logger.error({ error, userId: user.id }, 'Failed to decrypt TOTP secret');
    }
  }

  const recovery = await prisma.recoveryCode.findFirst({
    where: { userId: user.id, codeHash: hashRecoveryCode(normalized), usedAt: null },
  });

  if (recovery) {
    const claimed = await prisma.recoveryCode.updateMany({
      where: { id: recovery.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 1) return { valid: true, usedRecoveryCode: true };
  }

  return { valid: false, usedRecoveryCode: false };
}

class InvalidSecondFactorError extends Error {}

async function recordInvalidChallenge(challengeId: string): Promise<void> {
  await prisma.twoFactorChallenge.update({
    where: { id: challengeId },
    data: { attempts: { increment: 1 } },
  });
}

export async function verifyTwoFactorChallenge(
  challengeToken: string,
  code: string,
  meta: RequestMeta,
): Promise<User> {
  const challenge = await prisma.twoFactorChallenge.findUnique({
    where: { tokenHash: hashOpaqueToken(challengeToken) },
    include: { user: true },
  });

  if (!challenge || challenge.consumedAt) {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid two-factor challenge');
  }

  if (challenge.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, 'CHALLENGE_EXPIRED', 'Two-factor challenge has expired');
  }

  if (challenge.attempts >= 5) {
    await prisma.twoFactorChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    });
    throw new AppError(401, 'INVALID_2FA_CODE', 'Invalid two-factor code');
  }

  if (challenge.user.status === 'DISABLED' || !challenge.user.twoFactorEnabled) {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid two-factor challenge');
  }

  const consumed = await consumeSecondFactor(challenge.user, code);

  if (!consumed.valid) {
    await recordInvalidChallenge(challenge.id);
    await audit('login_fail', {
      userId: challenge.userId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
      metadata: { reason: 'invalid_2fa' },
    });
    throw new AppError(401, 'INVALID_2FA_CODE', 'Invalid two-factor code');
  }

  const now = new Date();
  const claimedChallenge = await prisma.twoFactorChallenge.updateMany({
    where: { id: challenge.id, consumedAt: null },
    data: { consumedAt: now },
  });

  if (claimedChallenge.count !== 1) {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid two-factor challenge');
  }

  await prisma.user.update({
    where: { id: challenge.userId },
    data: { failedAttempts: 0, lockoutLevel: 0, lockedUntil: null },
  });

  if (consumed.usedRecoveryCode) {
    await audit('recovery_code_used', {
      userId: challenge.userId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    });
  }

  await audit('2fa_verified', {
    userId: challenge.userId,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
    metadata: { method: consumed.usedRecoveryCode ? 'recovery_code' : 'totp' },
  });
  await audit('login_ok', {
    userId: challenge.userId,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
    metadata: { twoFactor: true },
  });

  const freshUser = await prisma.user.findUnique({ where: { id: challenge.userId } });
  if (!freshUser) throw new AppError(400, 'INVALID_TOKEN', 'Invalid two-factor challenge');

  return freshUser;
}

async function assertPassword(user: User, password: string): Promise<void> {
  const matches = await verifyPassword(user.passwordHash, password);
  if (!matches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid password');
  }
}

export async function disableTwoFactor(
  user: User,
  password: string,
  code: string,
): Promise<void> {
  if (!user.twoFactorEnabled) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Two-factor authentication is not enabled');
  }

  await assertPassword(user, password);
  const consumed = await consumeSecondFactor(user, code);
  if (!consumed.valid) {
    throw new AppError(401, 'INVALID_2FA_CODE', 'Invalid two-factor code');
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorLastUsedStep: null,
      },
    }),
    prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
    prisma.twoFactorChallenge.updateMany({
      where: { userId: user.id, consumedAt: null },
      data: { consumedAt: now },
    }),
  ]);

  await audit('2fa_disabled', {
    userId: user.id,
    metadata: consumed.usedRecoveryCode ? { method: 'recovery_code' } : { method: 'totp' },
  });
}

export async function regenerateRecoveryCodes(user: User, password: string): Promise<string[]> {
  if (!user.twoFactorEnabled) {
    throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Two-factor authentication is not enabled');
  }

  await assertPassword(user, password);
  return generateRecoveryCodes(user.id);
}
