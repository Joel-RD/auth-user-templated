import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma.js';
import { mailer } from '../../src/modules/email/mailer.js';
import { app } from '../../src/app.js';
import { createUser, resetDatabase } from '../helpers/db.js';
import { accessToken, findCookie, refreshCookiePair } from '../helpers/http.js';
import request from 'supertest';

describe('registration and email verification', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase();

    vi.spyOn(mailer, 'sendVerificationEmail').mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('registers an unverified user, verifies the email and logs in automatically', async () => {
    let verificationToken = '';
    vi.spyOn(mailer, 'sendVerificationEmail').mockImplementation(async (input) => {
      verificationToken = input.token;
    });

    const register = await request(app)
      .post('/auth/register')
      .send({ email: '  New.User@Example.COM ', password: 'Correct-Horse-Battery-Staple-9' });

    expect(register.status).toBe(202);
    expect(register.body.message).toContain('If the account can be created');

    const stored = await prisma.user.findUnique({ where: { email: 'new.user@example.com' } });
    expect(stored?.status).toBe('UNVERIFIED');
    expect(stored?.emailVerifiedAt).toBeNull();
    expect(verificationToken).not.toBe('');

    const verify = await request(app)
      .post('/auth/verify-email')
      .send({ token: verificationToken });

    expect(verify.status).toBe(200);
    expect(verify.body.user.email).toBe('new.user@example.com');
    expect(verify.body.user.emailVerifiedAt).toBeTruthy();

    const cookie = findCookie(verify);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/auth/i);
    expect(cookie).toMatch(/Max-Age=/i);

    const me = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${accessToken(verify.body)}`);

    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('new.user@example.com');
    expect(me.body.user).not.toHaveProperty('passwordHash');

    const replay = await request(app)
      .post('/auth/verify-email')
      .send({ token: verificationToken });

    expect(replay.status).toBe(400);
    expect(replay.body.code).toBe('INVALID_TOKEN');
  });

  it('does not reveal whether a registered email already exists', async () => {
    const { user } = await createUser({ email: 'existing@example.com' });

    const response = await request(app)
      .post('/auth/register')
      .send({ email: 'existing@example.com', password: 'Another-Strong-Password-9' });

    expect(response.status).toBe(202);
    expect(await prisma.user.count()).toBe(1);
    expect((await prisma.user.findUnique({ where: { id: user.id } }))?.email).toBe(
      'existing@example.com',
    );
    expect(mailer.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('requires email verification before login when enabled', async () => {
    const { user, password } = await createUser({
      email: 'pending@example.com',
      verified: false,
    });

    const login = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });

    expect(login.status).toBe(403);
    expect(login.body.code).toBe('VERIFICATION_REQUIRED');
  });

  it('issues a rotating refresh cookie on login and rejects the old cookie after refresh', async () => {
    const { user, password } = await createUser({ email: 'session@example.com' });

    const login = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });

    expect(login.status).toBe(200);
    const originalCookie = refreshCookiePair(login);
    expect(originalCookie).toBeTruthy();

    const refresh = await request(app).post('/auth/refresh').set('Cookie', originalCookie!);
    expect(refresh.status).toBe(200);
    expect(accessToken(refresh.body)).toBeTruthy();

    const rotatedCookie = refreshCookiePair(refresh);
    expect(rotatedCookie).toBeTruthy();
    expect(rotatedCookie).not.toBe(originalCookie);

    const replay = await request(app).post('/auth/refresh').set('Cookie', originalCookie!);
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('INVALID_TOKEN');

    // Reuse detection revokes the whole family, including the freshly rotated token.
    const rotatedAfterReuse = await request(app)
      .post('/auth/refresh')
      .set('Cookie', rotatedCookie!);
    expect(rotatedAfterReuse.status).toBe(401);

    const tokens = await prisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(tokens.length).toBeGreaterThanOrEqual(2);
    expect(tokens.every((token) => token.revokedAt !== null)).toBe(true);
  });
});
