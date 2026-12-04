import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { prisma } from '../../src/lib/prisma.js';
import { hashRecoveryCode } from '../../src/lib/token.js';
import { currentTimeStep, generateTotp } from '../../src/lib/totp.js';
import { mailer } from '../../src/modules/email/mailer.js';
import { createUser, resetDatabase } from '../helpers/db.js';
import { accessToken, refreshCookiePair } from '../helpers/http.js';

describe('two-factor authentication', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase();
    vi.spyOn(mailer, 'sendVerificationEmail').mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('enrolls, confirms, requires a challenge at login and enforces one-time codes', async () => {
    const { user, password } = await createUser({ email: 'twofactor@example.com' });

    const firstLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    expect(firstLogin.status).toBe(200);
    const sessionToken = accessToken(firstLogin.body);

    const enroll = await request(app)
      .post('/auth/2fa/enroll')
      .set('Authorization', `Bearer ${sessionToken}`);
    expect(enroll.status).toBe(200);
    expect(enroll.body.secret).toMatch(/^[A-Z2-7]+$/);
    expect(enroll.body.otpauthUri).toContain('otpauth://totp/');

    const confirmCode = generateTotp(enroll.body.secret, currentTimeStep());
    const confirm = await request(app)
      .post('/auth/2fa/confirm')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ code: confirmCode });

    expect(confirm.status).toBe(200);
    expect(confirm.body.recoveryCodes).toHaveLength(10);
    const firstRecoveryCode = confirm.body.recoveryCodes[0] as string;
    expect(firstRecoveryCode).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/);

    const challengeLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    expect(challengeLogin.status).toBe(200);
    expect(challengeLogin.body.requires2fa).toBe(true);
    expect(challengeLogin.body.challengeToken).toBeTruthy();
    expect(refreshCookiePair(challengeLogin)).toBeUndefined();

    const challengeToken = challengeLogin.body.challengeToken as string;
    const protectedRoute = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${challengeToken}`);
    expect(protectedRoute.status).toBe(401);
    expect(protectedRoute.body.code).toBe('INVALID_TOKEN');

    const verificationStep = currentTimeStep() + 1;
    const verificationCode = generateTotp(enroll.body.secret, verificationStep);

    const verify = await request(app)
      .post('/auth/2fa/verify')
      .send({ challengeToken, code: verificationCode });
    expect(verify.status).toBe(200);
    expect(accessToken(verify.body)).toBeTruthy();
    expect(verify.body.user.twoFactorEnabled).toBe(true);
    expect(refreshCookiePair(verify)).toBeTruthy();

    const me = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${accessToken(verify.body)}`);
    expect(me.status).toBe(200);

    // A fresh challenge with the same TOTP step is a replay.
    const replayLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    const replay = await request(app)
      .post('/auth/2fa/verify')
      .send({ challengeToken: replayLogin.body.challengeToken, code: verificationCode });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('INVALID_2FA_CODE');

    const recoveryLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    const recovery = await request(app)
      .post('/auth/2fa/verify')
      .send({
        challengeToken: recoveryLogin.body.challengeToken,
        code: firstRecoveryCode,
      });
    expect(recovery.status).toBe(200);

    const recoveryReuseLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    const recoveryReuse = await request(app)
      .post('/auth/2fa/verify')
      .send({
        challengeToken: recoveryReuseLogin.body.challengeToken,
        code: firstRecoveryCode,
      });
    expect(recoveryReuse.status).toBe(401);
    expect(recoveryReuse.body.code).toBe('INVALID_2FA_CODE');

    const usedRecovery = await prisma.recoveryCode.findFirst({
      where: { userId: user.id, codeHash: hashRecoveryCode(firstRecoveryCode) },
    });
    expect(usedRecovery?.usedAt).not.toBeNull();
  });

  it('disables two-factor authentication with password and a valid code', async () => {
    const { user, password } = await createUser({ email: 'disable-2fa@example.com' });

    const login = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    const sessionToken = accessToken(login.body);

    const enroll = await request(app)
      .post('/auth/2fa/enroll')
      .set('Authorization', `Bearer ${sessionToken}`);
    const confirmCode = generateTotp(enroll.body.secret, currentTimeStep());
    const confirm = await request(app)
      .post('/auth/2fa/confirm')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ code: confirmCode });
    expect(confirm.status).toBe(200);

    const disableCode = generateTotp(enroll.body.secret, currentTimeStep() + 1);
    const disable = await request(app)
      .post('/auth/2fa/disable')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ password, code: disableCode });

    expect(disable.status).toBe(204);

    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    expect(stored?.twoFactorEnabled).toBe(false);
    expect(stored?.twoFactorSecret).toBeNull();
    expect(await prisma.recoveryCode.count({ where: { userId: user.id } })).toBe(0);

    const loginWithout2fa = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    expect(loginWithout2fa.status).toBe(200);
    expect(loginWithout2fa.body.requires2fa).toBeUndefined();
  });

  it('regenerates recovery codes and invalidates the previous set', async () => {
    const { user, password } = await createUser({ email: 'regenerate@example.com' });

    const login = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });
    const sessionToken = accessToken(login.body);

    const enroll = await request(app)
      .post('/auth/2fa/enroll')
      .set('Authorization', `Bearer ${sessionToken}`);

    const confirm = await request(app)
      .post('/auth/2fa/confirm')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ code: generateTotp(enroll.body.secret, currentTimeStep()) });
    const oldCode = confirm.body.recoveryCodes[0] as string;

    const regenerate = await request(app)
      .post('/auth/2fa/recovery-codes/regenerate')
      .set('Authorization', `Bearer ${sessionToken}`)
      .send({ password });

    expect(regenerate.status).toBe(200);
    expect(regenerate.body.recoveryCodes).toHaveLength(10);
    expect(regenerate.body.recoveryCodes).not.toContain(oldCode);

    const oldHash = await prisma.recoveryCode.findUnique({
      where: { codeHash: hashRecoveryCode(oldCode) },
    });
    const newHash = await prisma.recoveryCode.findUnique({
      where: { codeHash: hashRecoveryCode(regenerate.body.recoveryCodes[0] as string) },
    });

    expect(oldHash).toBeNull();
    expect(newHash).not.toBeNull();
    expect(await prisma.recoveryCode.count({ where: { userId: user.id } })).toBe(10);
  });
});
