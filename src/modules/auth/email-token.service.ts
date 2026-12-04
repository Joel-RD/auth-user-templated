import type { EmailTokenType } from '@prisma/client';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../lib/token.js';

const RESEND_COOLDOWN_MS = 60_000;

export async function issueEmailToken(
  userId: string,
  type: EmailTokenType,
  ttlMinutes: number,
): Promise<{ token: string; expiresAt: Date }> {
  const now = new Date();
  const token = generateOpaqueToken();
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);

  await prisma.$transaction([
    prisma.emailToken.updateMany({
      where: { userId, type, consumedAt: null },
      data: { consumedAt: now },
    }),
    prisma.emailToken.create({
      data: {
        userId,
        type,
        tokenHash: hashOpaqueToken(token),
        expiresAt,
      },
    }),
  ]);

  return { token, expiresAt };
}

export async function getEmailToken(rawToken: string, type: EmailTokenType) {
  const token = await prisma.emailToken.findUnique({
    where: { tokenHash: hashOpaqueToken(rawToken) },
    include: { user: true },
  });

  if (!token || token.type !== type || token.consumedAt) {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid token');
  }
  if (token.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, 'TOKEN_EXPIRED', 'Token has expired');
  }

  return token;
}

export function verificationResendAllowed(lastCreatedAt: Date | undefined): boolean {
  if (!lastCreatedAt) return true;
  return Date.now() - lastCreatedAt.getTime() >= RESEND_COOLDOWN_MS;
}
