import { Prisma, type User } from '@prisma/client';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { hashPassword, verifyAgainstDummyPassword, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../lib/token.js';
import { mailer, sendMailSafely } from '../email/mailer.js';
import { audit } from '../security/audit.service.js';
import type { LoginInput, RegisterInput } from './auth.schemas.js';
import { getEmailToken, issueEmailToken, verificationResendAllowed } from './email-token.service.js';
import type { RequestMeta } from './session.service.js';

export const GENERIC_REGISTER_MESSAGE =
  'If the account can be created, a verification message will be sent.';
export const GENERIC_RESEND_MESSAGE =
  'If the account exists and needs verification, a new message will be sent.';

function requestContext(meta: RequestMeta) {
  return {
    ip: meta.ip ?? null,
    userAgent: meta.userAgent ?? null,
  };
}

async function sendVerificationToken(user: User): Promise<boolean> {
  const latest = await prisma.emailToken.findFirst({
    where: { userId: user.id, type: 'VERIFY_EMAIL', consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });

  if (!verificationResendAllowed(latest?.createdAt)) return false;

  const { token, expiresAt } = await issueEmailToken(
    user.id,
    'VERIFY_EMAIL',
    env.EMAIL_TOKEN_TTL_MINUTES,
  );

  await sendMailSafely(() =>
    mailer.sendVerificationEmail({ to: user.email, token, expiresAt }),
  );

  return true;
}

export async function registerUser(input: RegisterInput, meta: RequestMeta): Promise<void> {
  // Hash before looking up the account so timing does not reveal existing emails.
  const passwordHash = await hashPassword(input.password);
  const existing = await prisma.user.findUnique({ where: { email: input.email } });

  if (existing) {
    if (!existing.emailVerifiedAt && existing.status !== 'DISABLED') {
      await sendVerificationToken(existing);
    }
    return;
  }

  const requireVerification = env.REQUIRE_EMAIL_VERIFICATION;
  const now = new Date();

  let user: User;
  try {
    user = await prisma.user.create({
      data: {
        email: input.email,
        passwordHash,
        status: requireVerification ? 'UNVERIFIED' : 'ACTIVE',
        emailVerifiedAt: requireVerification ? null : now,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      // Concurrent registration: keep the response generic.
      return;
    }
    throw error;
  }

  await audit('register', {
    userId: user.id,
    ...requestContext(meta),
  });

  if (requireVerification) {
    await sendVerificationToken(user);
  }
}

export async function resendVerification(email: string, meta: RequestMeta): Promise<void> {
  if (!env.REQUIRE_EMAIL_VERIFICATION) return;

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.emailVerifiedAt || user.status === 'DISABLED') return;

  await sendVerificationToken(user);

  logger.debug({ userId: user.id, ip: meta.ip }, 'Verification resend requested');
}

export async function verifyEmail(rawToken: string): Promise<User> {
  const emailToken = await getEmailToken(rawToken, 'VERIFY_EMAIL');

  if (emailToken.user.status === 'DISABLED') {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid token');
  }

  const now = new Date();

  const user = await prisma.$transaction(async (transaction) => {
    const consumed = await transaction.emailToken.updateMany({
      where: { id: emailToken.id, consumedAt: null },
      data: { consumedAt: now },
    });

    if (consumed.count !== 1) {
      throw new AppError(400, 'INVALID_TOKEN', 'Invalid token');
    }

    return transaction.user.update({
      where: { id: emailToken.userId },
      data: {
        emailVerifiedAt: emailToken.user.emailVerifiedAt ?? now,
        status: 'ACTIVE',
      },
    });
  });

  await audit('verify_email', { userId: user.id });

  return user;
}

export type LoginOutcome =
  | { kind: 'session'; user: User }
  | { kind: 'two_factor'; user: User; challengeToken: string };

async function createTwoFactorChallenge(userId: string): Promise<string> {
  const now = new Date();
  const rawToken = generateOpaqueToken();
  const expiresAt = new Date(now.getTime() + env.TWO_FACTOR_CHALLENGE_TTL_SECONDS * 1000);

  await prisma.$transaction([
    prisma.twoFactorChallenge.updateMany({
      where: { userId, consumedAt: null },
      data: { consumedAt: now },
    }),
    prisma.twoFactorChallenge.create({
      data: {
        userId,
        tokenHash: hashOpaqueToken(rawToken),
        expiresAt,
      },
    }),
  ]);

  return rawToken;
}

async function resetLoginFailures(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { failedAttempts: 0, lockoutLevel: 0, lockedUntil: null },
  });
}

async function recordFailedLogin(
  user: User,
  meta: RequestMeta,
): Promise<{ lockedUntil: Date; lockoutLevel: number } | null> {
  const nextAttempts = user.failedAttempts + 1;

  if (nextAttempts >= env.MAX_LOGIN_ATTEMPTS) {
    const lockoutLevel = Math.min(user.lockoutLevel + 1, 3);
    const minutes = Math.min(env.LOCKOUT_MINUTES * 2 ** (lockoutLevel - 1), 60);
    const lockedUntil = new Date(Date.now() + minutes * 60_000);

    await prisma.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockoutLevel, lockedUntil },
    });

    await audit('login_fail', {
      userId: user.id,
      ...requestContext(meta),
      metadata: { reason: 'invalid_password', attempts: nextAttempts },
    });
    await audit('lockout', {
      userId: user.id,
      ...requestContext(meta),
      metadata: { lockoutLevel, minutes },
    });

    return { lockedUntil, lockoutLevel };
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { failedAttempts: nextAttempts, lockedUntil: null },
  });

  await audit('login_fail', {
    userId: user.id,
    ...requestContext(meta),
    metadata: { reason: 'invalid_password', attempts: nextAttempts },
  });

  return null;
}

export async function loginUser(input: LoginInput, meta: RequestMeta): Promise<LoginOutcome> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  if (!user) {
    await verifyAgainstDummyPassword(input.password);
    await audit('login_fail', {
      ...requestContext(meta),
      metadata: { reason: 'unknown_account' },
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    await audit('login_fail', {
      userId: user.id,
      ...requestContext(meta),
      metadata: { reason: 'locked' },
    });
    throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked', {
      lockedUntil: user.lockedUntil,
    });
  }

  if (user.status === 'DISABLED') {
    await audit('login_fail', {
      userId: user.id,
      ...requestContext(meta),
      metadata: { reason: 'disabled' },
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const passwordMatches = await verifyPassword(user.passwordHash, input.password);

  if (!passwordMatches) {
    const lock = await recordFailedLogin(user, meta);
    if (lock) {
      throw new AppError(423, 'ACCOUNT_LOCKED', 'Account temporarily locked', {
        lockedUntil: lock.lockedUntil,
      });
    }
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (env.REQUIRE_EMAIL_VERIFICATION && !user.emailVerifiedAt) {
    await resetLoginFailures(user.id);
    throw new AppError(403, 'VERIFICATION_REQUIRED', 'Email verification is required');
  }

  await resetLoginFailures(user.id);

  if (user.twoFactorEnabled) {
    const challengeToken = await createTwoFactorChallenge(user.id);
    return { kind: 'two_factor', user, challengeToken };
  }

  await audit('login_ok', {
    userId: user.id,
    ...requestContext(meta),
  });

  return { kind: 'session', user };
}
