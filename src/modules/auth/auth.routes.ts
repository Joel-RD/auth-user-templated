import { Router } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { hashOpaqueToken } from '../../lib/token.js';
import { ipKey, rateLimit } from '../../middlewares/rate-limit.js';
import { validate } from '../../middlewares/validate.js';
import { toPublicUser } from '../users/users.service.js';
import {
  GENERIC_REGISTER_MESSAGE,
  GENERIC_RESEND_MESSAGE,
  loginUser,
  registerUser,
  resendVerification,
  verifyEmail,
} from './auth.service.js';
import {
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  verifyEmailSchema,
  type LoginInput,
  type RegisterInput,
  type ResendVerificationInput,
  type VerifyEmailInput,
} from './auth.schemas.js';
import { issueSession, logoutSession, rotateSession } from './session.service.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const FIFTEEN_MINUTES_MS = 15 * MINUTE_MS;

export const authRouter = Router();

function requestMeta(request: Parameters<typeof ipKey>[0]) {
  return {
    ip: request.ip ?? null,
    userAgent: request.get('user-agent') ?? null,
  };
}

function accountBucket(request: Parameters<typeof ipKey>[0]): string {
  const body = request.validated?.body as { email?: string } | undefined;
  return hashOpaqueToken(`account:${body?.email ?? 'unknown'}`);
}

authRouter.post(
  '/register',
  validate({ body: registerSchema }),
  rateLimit({
    scope: 'register:ip',
    limit: 3,
    windowMs: HOUR_MS,
    key: ipKey,
    message: 'Too many registration attempts. Try again later.',
  }),
  async (request, response) => {
    const body = request.validated!.body as RegisterInput;
    await registerUser(body, requestMeta(request));
    response.status(202).json({ message: GENERIC_REGISTER_MESSAGE });
  },
);

authRouter.post(
  '/verify-email',
  validate({ body: verifyEmailSchema }),
  rateLimit({ scope: 'verify-email:ip', limit: 30, windowMs: HOUR_MS, key: ipKey }),
  async (request, response) => {
    const body = request.validated!.body as VerifyEmailInput;
    const user = await verifyEmail(body.token);
    const session = await issueSession(user.id, requestMeta(request), response);

    response.status(200).json({ accessToken: session.accessToken, user: toPublicUser(user) });
  },
);

authRouter.post(
  '/resend-verification',
  validate({ body: resendVerificationSchema }),
  rateLimit({
    scope: 'resend:account',
    limit: 1,
    windowMs: MINUTE_MS,
    key: accountBucket,
    message: 'Please wait before requesting another email.',
  }),
  rateLimit({ scope: 'resend:ip', limit: 10, windowMs: HOUR_MS, key: ipKey }),
  async (request, response) => {
    const body = request.validated!.body as ResendVerificationInput;
    await resendVerification(body.email, requestMeta(request));
    response.status(202).json({ message: GENERIC_RESEND_MESSAGE });
  },
);

authRouter.post(
  '/login',
  validate({ body: loginSchema }),
  rateLimit({ scope: 'login:ip', limit: 20, windowMs: FIFTEEN_MINUTES_MS, key: ipKey }),
  rateLimit({
    scope: 'login:account',
    limit: 5,
    windowMs: FIFTEEN_MINUTES_MS,
    key: accountBucket,
    message: 'Too many login attempts. Try again later.',
  }),
  async (request, response) => {
    const body = request.validated!.body as LoginInput;
    const outcome = await loginUser(body, requestMeta(request));

    if (outcome.kind === 'two_factor') {
      response.status(200).json({
        requires2fa: true,
        challengeToken: outcome.challengeToken,
      });
      return;
    }

    const session = await issueSession(outcome.user.id, requestMeta(request), response);
    response.status(200).json({
      accessToken: session.accessToken,
      user: toPublicUser(outcome.user),
    });
  },
);

authRouter.post(
  '/refresh',
  rateLimit({ scope: 'refresh:ip', limit: 60, windowMs: HOUR_MS, key: ipKey }),
  async (request, response) => {
    const token = request.cookies?.[env.REFRESH_COOKIE_NAME] as string | undefined;
    if (!token) {
      throw new AppError(401, 'INVALID_TOKEN', 'Refresh token is missing');
    }

    const session = await rotateSession(token, requestMeta(request), response);
    response.status(200).json({ accessToken: session.accessToken });
  },
);

authRouter.post('/logout', async (request, response) => {
  const token = request.cookies?.[env.REFRESH_COOKIE_NAME] as string | undefined;
  await logoutSession(token, response);
  response.status(204).send();
});
