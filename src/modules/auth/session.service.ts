import type { Response } from 'express';
import { env } from '../../config/env.js';
import { clearRefreshCookie, setRefreshCookie } from '../../lib/cookie.js';
import { AppError } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import {
  generateOpaqueToken,
  hashOpaqueToken,
  newFamilyId,
  signAccessToken,
} from '../../lib/token.js';
import { audit } from '../security/audit.service.js';

export interface RequestMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface IssuedSession {
  accessToken: string;
  refreshExpiresAt: Date;
}

function refreshExpiry(): Date {
  return new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}

export async function issueSession(
  userId: string,
  meta: RequestMeta,
  response: Response,
): Promise<IssuedSession> {
  const token = generateOpaqueToken();
  const expiresAt = refreshExpiry();

  await prisma.refreshToken.create({
    data: {
      userId,
      familyId: newFamilyId(),
      tokenHash: hashOpaqueToken(token),
      expiresAt,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    },
  });

  setRefreshCookie(response, token, expiresAt);
  return { accessToken: await signAccessToken(userId), refreshExpiresAt: expiresAt };
}

async function revokeFamily(familyId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function rotateSession(
  rawToken: string,
  meta: RequestMeta,
  response: Response,
): Promise<IssuedSession> {
  const now = new Date();
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashOpaqueToken(rawToken) },
    include: { user: true },
  });

  if (!existing) {
    clearRefreshCookie(response);
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid refresh token');
  }

  if (existing.revokedAt) {
    // A previously rotated token came back: assume theft and burn the family.
    await revokeFamily(existing.familyId);
    await audit('refresh_reuse', {
      userId: existing.userId,
      ip: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
      metadata: { familyId: existing.familyId },
    });
    clearRefreshCookie(response);
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid refresh token');
  }

  if (existing.expiresAt.getTime() <= now.getTime()) {
    await prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: now },
    });
    clearRefreshCookie(response);
    throw new AppError(401, 'TOKEN_EXPIRED', 'Refresh token has expired');
  }

  if (existing.user.status === 'DISABLED') {
    await revokeFamily(existing.familyId);
    clearRefreshCookie(response);
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid refresh token');
  }

  const newToken = generateOpaqueToken();
  const newExpiresAt = refreshExpiry();

  const created = await prisma.$transaction(async (transaction) => {
    const claimed = await transaction.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now },
    });

    if (claimed.count !== 1) {
      // Concurrent rotation/reuse: revoke the whole family.
      await transaction.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid refresh token');
    }

    const next = await transaction.refreshToken.create({
      data: {
        userId: existing.userId,
        familyId: existing.familyId,
        tokenHash: hashOpaqueToken(newToken),
        expiresAt: newExpiresAt,
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });

    await transaction.refreshToken.update({
      where: { id: existing.id },
      data: { replacedById: next.id },
    });

    return next;
  });

  setRefreshCookie(response, newToken, created.expiresAt);
  return { accessToken: await signAccessToken(existing.userId), refreshExpiresAt: created.expiresAt };
}

export async function logoutSession(rawToken: string | undefined, response: Response): Promise<void> {
  if (rawToken) {
    const existing = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashOpaqueToken(rawToken) },
    });

    if (existing) {
      await revokeFamily(existing.familyId);
      await audit('logout', { userId: existing.userId });
    }
  }

  clearRefreshCookie(response);
}
