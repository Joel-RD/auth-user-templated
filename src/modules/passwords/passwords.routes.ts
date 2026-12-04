import { Router } from 'express';
import { clearRefreshCookie } from '../../lib/cookie.js';
import { hashOpaqueToken } from '../../lib/token.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { ipKey, rateLimit } from '../../middlewares/rate-limit.js';
import { validate } from '../../middlewares/validate.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type ResetPasswordInput,
} from './passwords.schemas.js';
import {
  GENERIC_FORGOT_MESSAGE,
  changePassword,
  forgotPassword,
  resetPassword,
} from './passwords.service.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const FIFTEEN_MINUTES_MS = 15 * MINUTE_MS;

export const passwordsRouter = Router();

function accountBucket(request: Parameters<typeof ipKey>[0]): string {
  const body = request.validated?.body as { email?: string } | undefined;
  return hashOpaqueToken(`forgot:${body?.email ?? 'unknown'}`);
}

passwordsRouter.post(
  '/forgot',
  validate({ body: forgotPasswordSchema }),
  rateLimit({
    scope: 'forgot:account',
    limit: 1,
    windowMs: FIFTEEN_MINUTES_MS,
    key: accountBucket,
    message: 'Please wait before requesting another reset email.',
  }),
  rateLimit({ scope: 'forgot:ip', limit: 3, windowMs: HOUR_MS, key: ipKey }),
  async (request, response) => {
    const body = request.validated!.body as ForgotPasswordInput;
    await forgotPassword(body.email);
    response.status(202).json({ message: GENERIC_FORGOT_MESSAGE });
  },
);

passwordsRouter.post(
  '/reset',
  validate({ body: resetPasswordSchema }),
  rateLimit({ scope: 'reset:ip', limit: 10, windowMs: HOUR_MS, key: ipKey }),
  async (request, response) => {
    const body = request.validated!.body as ResetPasswordInput;
    await resetPassword(body);
    response.status(204).send();
  },
);

passwordsRouter.post(
  '/change',
  authenticate,
  validate({ body: changePasswordSchema }),
  rateLimit({
    scope: 'password-change:user',
    limit: 5,
    windowMs: FIFTEEN_MINUTES_MS,
    key: (request) => request.user?.id ?? ipKey(request),
  }),
  async (request, response) => {
    const body = request.validated!.body as ChangePasswordInput;
    await changePassword(request.user!, body);
    clearRefreshCookie(response);
    response.status(204).send();
  },
);
