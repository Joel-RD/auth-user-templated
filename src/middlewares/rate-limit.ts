import type { Request, RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import { audit } from '../modules/security/audit.service.js';
import { consumeRateLimit } from '../modules/security/rate-limit.service.js';

export interface RateLimitOptions {
  /** Stable bucket scope, e.g. "login:ip". */
  scope: string;
  limit: number;
  windowMs: number;
  key: (request: Request) => string;
  message?: string;
}

export function rateLimit(options: RateLimitOptions): RequestHandler {
  return async (request, response, next) => {
    try {
      const bucketKey = `${options.scope}:${options.key(request)}`;
      const result = await consumeRateLimit(bucketKey, options.limit, options.windowMs);

      response.setHeader('X-RateLimit-Limit', String(result.limit));
      response.setHeader('X-RateLimit-Remaining', String(Math.max(0, result.limit - result.count)));
      response.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt.getTime() / 1000)));

      // if (!result.allowed) {
      //   response.setHeader('Retry-After', String(result.retryAfterSeconds));
      //   await audit('rate_limited', {
      //     ip: request.ip ?? null,
      //     userAgent: request.get('user-agent') ?? null,
      //     metadata: { scope: options.scope },
      //   });
      //   throw new AppError(
      //     429,
      //     'RATE_LIMITED',
      //     options.message ?? 'Too many requests. Try again later.',
      //     { retryAfterSeconds: result.retryAfterSeconds },
      //   );
      // }

      next();
    } catch (error) {
      next(error);
    }
  };
}

export function ipKey(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}
