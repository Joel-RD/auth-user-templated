import { Router } from 'express';
import { hashOpaqueToken } from '../../lib/token.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { rateLimit } from '../../middlewares/rate-limit.js';
import { validate } from '../../middlewares/validate.js';
import { toPublicUser } from '../users/users.service.js';
import { issueSession } from '../auth/session.service.js';
import {
  confirmTwoFactorSchema,
  disableTwoFactorSchema,
  regenerateRecoveryCodesSchema,
  verifyTwoFactorSchema,
  type ConfirmTwoFactorInput,
  type DisableTwoFactorInput,
  type RegenerateRecoveryCodesInput,
  type VerifyTwoFactorInput,
} from './two-factor.schemas.js';
import {
  confirmTwoFactor,
  disableTwoFactor,
  enrollTwoFactor,
  regenerateRecoveryCodes,
  verifyTwoFactorChallenge,
} from './two-factor.service.js';

const FIVE_MINUTES_MS = 5 * 60_000;

export const twoFactorRouter = Router();

twoFactorRouter.post('/enroll', authenticate, async (request, response) => {
  const enrollment = await enrollTwoFactor(request.user!);
  response.status(200).json(enrollment);
});

twoFactorRouter.post(
  '/confirm',
  authenticate,
  validate({ body: confirmTwoFactorSchema }),
  async (request, response) => {
    const body = request.validated!.body as ConfirmTwoFactorInput;
    const recoveryCodes = await confirmTwoFactor(request.user!, body.code);
    response.status(200).json({ recoveryCodes });
  },
);

twoFactorRouter.post(
  '/verify',
  validate({ body: verifyTwoFactorSchema }),
  rateLimit({
    scope: '2fa:challenge',
    limit: 5,
    windowMs: FIVE_MINUTES_MS,
    key: (request) => {
      const body = request.validated?.body as { challengeToken?: string } | undefined;
      return hashOpaqueToken(`challenge:${body?.challengeToken ?? 'unknown'}`);
    },
    message: 'Too many two-factor attempts. Try again later.',
  }),
  async (request, response) => {
    const body = request.validated!.body as VerifyTwoFactorInput;
    const user = await verifyTwoFactorChallenge(body.challengeToken, body.code, {
      ip: request.ip ?? null,
      userAgent: request.get('user-agent') ?? null,
    });

    const session = await issueSession(user.id, {
      ip: request.ip ?? null,
      userAgent: request.get('user-agent') ?? null,
    }, response);

    response.status(200).json({ accessToken: session.accessToken, user: toPublicUser(user) });
  },
);

twoFactorRouter.post(
  '/disable',
  authenticate,
  validate({ body: disableTwoFactorSchema }),
  async (request, response) => {
    const body = request.validated!.body as DisableTwoFactorInput;
    await disableTwoFactor(request.user!, body.password, body.code);
    response.status(204).send();
  },
);

twoFactorRouter.post(
  '/recovery-codes/regenerate',
  authenticate,
  validate({ body: regenerateRecoveryCodesSchema }),
  async (request, response) => {
    const body = request.validated!.body as RegenerateRecoveryCodesInput;
    const recoveryCodes = await regenerateRecoveryCodes(request.user!, body.password);
    response.status(200).json({ recoveryCodes });
  },
);
