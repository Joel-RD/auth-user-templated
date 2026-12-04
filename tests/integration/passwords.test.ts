import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { encryptSecret } from '../../src/lib/crypto.js';
import { verifyPassword } from '../../src/lib/password.js';
import { prisma } from '../../src/lib/prisma.js';
import { generateTotpSecret } from '../../src/lib/totp.js';
import { mailer } from '../../src/modules/email/mailer.js';
import { createUser, resetDatabase } from '../helpers/db.js';
import { accessToken, refreshCookiePair } from '../helpers/http.js';

describe('password reset and change', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase();
    vi.spyOn(mailer, 'sendVerificationEmail').mockResolvedValue(undefined);
    vi.spyOn(mailer, 'sendPasswordResetEmail').mockResolvedValue(undefined);
    vi.spyOn(mailer, 'sendPasswordChangedEmail').mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('resets the password, revokes sessions, keeps 2FA enabled and consumes the token once', async () => {
    const oldPassword = 'Old-Correct-Horse-Battery-9';
    const newPassword = 'New-Correct-Horse-Battery-9';
    const { user } = await createUser({ email: 'reset@example.com', password: oldPassword });

    const login = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: oldPassword });
    const originalCookie = refreshCookiePair(login);
    expect(originalCookie).toBeTruthy();

    await prisma.user.update({
      where: { id: user.id },
      data: {
        twoFactorEnabled: true,
        twoFactorSecret: encryptSecret(generateTotpSecret()),
      },
    });

    let resetToken = '';
    vi.spyOn(mailer, 'sendPasswordResetEmail').mockImplementation(async (input) => {
      resetToken = input.token;
    });

    const forgot = await request(app).post('/auth/password/forgot').send({ email: user.email });
    expect(forgot.status).toBe(202);
    expect(resetToken).not.toBe('');

    const reset = await request(app)
      .post('/auth/password/reset')
      .send({ token: resetToken, newPassword });

    expect(reset.status).toBe(204);

    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    expect(stored?.twoFactorEnabled).toBe(true);
    expect(stored?.twoFactorSecret).not.toBeNull();
    await expect(verifyPassword(stored!.passwordHash, oldPassword)).resolves.toBe(false);
    await expect(verifyPassword(stored!.passwordHash, newPassword)).resolves.toBe(true);

    const refreshTokens = await prisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(refreshTokens.length).toBeGreaterThan(0);
    expect(refreshTokens.every((token) => token.revokedAt !== null)).toBe(true);

    const reuseToken = await request(app)
      .post('/auth/password/reset')
      .send({ token: resetToken, newPassword: 'Another-Correct-Horse-9' });
    expect(reuseToken.status).toBe(400);
    expect(reuseToken.body.code).toBe('INVALID_TOKEN');

    const revokedRefresh = await request(app)
      .post('/auth/refresh')
      .set('Cookie', originalCookie!);
    expect(revokedRefresh.status).toBe(401);

    const oldLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: oldPassword });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: newPassword });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.requires2fa).toBe(true);
  });

  it('changes the password for an authenticated user and revokes all sessions', async () => {
    const oldPassword = 'Current-Correct-Horse-9';
    const newPassword = 'Updated-Correct-Horse-9';
    const { user } = await createUser({ email: 'change@example.com', password: oldPassword });

    const login = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: oldPassword });
    const cookie = refreshCookiePair(login);
    const token = accessToken(login.body);

    const change = await request(app)
      .post('/auth/password/change')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: oldPassword, newPassword });

    expect(change.status).toBe(204);

    const refresh = await request(app).post('/auth/refresh').set('Cookie', cookie!);
    expect(refresh.status).toBe(401);

    const oldLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: oldPassword });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: newPassword });
    expect(newLogin.status).toBe(200);
  });

  it('returns a generic response for unknown emails without sending mail', async () => {
    const response = await request(app)
      .post('/auth/password/forgot')
      .send({ email: 'missing@example.com' });

    expect(response.status).toBe(202);
    expect(mailer.sendPasswordResetEmail).not.toHaveBeenCalled();
  });
});
