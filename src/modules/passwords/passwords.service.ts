import type { User } from '@prisma/client';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import { mailer, sendMailSafely } from '../email/mailer.js';
import { audit } from '../security/audit.service.js';
import { getEmailToken, issueEmailToken } from '../auth/email-token.service.js';
import type { ChangePasswordInput, ResetPasswordInput } from './passwords.schemas.js';

export const GENERIC_FORGOT_MESSAGE =
  'If an account exists for that email, a password reset message will be sent.';

export async function forgotPassword(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.status === 'DISABLED') return;

  const { token, expiresAt } = await issueEmailToken(
    user.id,
    'RESET_PASSWORD',
    env.RESET_TOKEN_TTL_MINUTES,
  );

  await sendMailSafely(() =>
    mailer.sendPasswordResetEmail({ to: user.email, token, expiresAt }),
  );
}

export async function resetPassword(input: ResetPasswordInput): Promise<void> {
  const emailToken = await getEmailToken(input.token, 'RESET_PASSWORD');

  if (emailToken.user.status === 'DISABLED') {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid token');
  }

  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();

  await prisma.$transaction(async (transaction) => {
    const claimed = await transaction.emailToken.updateMany({
      where: { id: emailToken.id, consumedAt: null },
      data: { consumedAt: now },
    });

    if (claimed.count !== 1) {
      throw new AppError(400, 'INVALID_TOKEN', 'Invalid token');
    }

    await transaction.user.update({
      where: { id: emailToken.userId },
      data: {
        passwordHash,
        failedAttempts: 0,
        lockoutLevel: 0,
        lockedUntil: null,
        // Receiving the emailed token proves control of the mailbox.
        ...(emailToken.user.emailVerifiedAt
          ? {}
          : { emailVerifiedAt: now, status: 'ACTIVE' as const }),
      },
    });

    await transaction.refreshToken.updateMany({
      where: { userId: emailToken.userId, revokedAt: null },
      data: { revokedAt: now },
    });

    await transaction.emailToken.updateMany({
      where: { userId: emailToken.userId, type: 'RESET_PASSWORD', consumedAt: null },
      data: { consumedAt: now },
    });
  });

  await audit('password_reset', { userId: emailToken.userId });
  await sendMailSafely(() =>
    mailer.sendPasswordChangedEmail({ to: emailToken.user.email, occurredAt: now }),
  );
}

export async function changePassword(user: User, input: ChangePasswordInput): Promise<void> {
  const currentMatches = await verifyPassword(user.passwordHash, input.currentPassword);
  if (!currentMatches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Current password is incorrect');
  }

  if (input.currentPassword === input.newPassword) {
    throw new AppError(400, 'WEAK_PASSWORD', 'New password must differ from the current password');
  }

  const passwordHash = await hashPassword(input.newPassword);
  const now = new Date();

  await prisma.$transaction(async (transaction) => {
    await transaction.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    await transaction.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    });
  });

  await audit('password_changed', { userId: user.id });
  await sendMailSafely(() =>
    mailer.sendPasswordChangedEmail({ to: user.email, occurredAt: now }),
  );
}
