import type { RequestHandler } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { verifyAccessToken } from '../lib/token.js';

export const authenticate: RequestHandler = async (request, _response, next) => {
  try {
    const header = request.headers.authorization;
    if (!header || !header.toLowerCase().startsWith('bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const token = header.slice(7).trim();
    const payload = await verifyAccessToken(token);
    if (!payload) {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired access token');
    }

    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user || user.status === 'DISABLED') {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired access token');
    }

    if (env.REQUIRE_EMAIL_VERIFICATION && !user.emailVerifiedAt) {
      throw new AppError(403, 'VERIFICATION_REQUIRED', 'Email verification is required');
    }

    request.user = user;
    next();
  } catch (error) {
    next(error);
  }
};
