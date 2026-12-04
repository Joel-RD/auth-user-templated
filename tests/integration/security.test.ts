import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { prisma } from '../../src/lib/prisma.js';
import { mailer } from '../../src/modules/email/mailer.js';
import { createUser, resetDatabase } from '../helpers/db.js';

describe('login lockout', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase();
    vi.spyOn(mailer, 'sendVerificationEmail').mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('locks the account after five failed attempts and escalates the lockout level', async () => {
    const { user, password } = await createUser({ email: 'lockout@example.com' });

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const response = await request(app)
        .post('/auth/login')
        .send({ email: user.email, password: 'definitely-wrong' });

      expect(response.status).toBe(401);
      expect(response.body.code).toBe('INVALID_CREDENTIALS');
    }

    const fifth = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password: 'definitely-wrong' });

    expect(fifth.status).toBe(423);
    expect(fifth.body.code).toBe('ACCOUNT_LOCKED');
    expect(fifth.body.details.lockedUntil).toBeTruthy();

    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    expect(stored?.failedAttempts).toBe(0);
    expect(stored?.lockoutLevel).toBe(1);
    expect(stored?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());

    const correctWhileLocked = await request(app)
      .post('/auth/login')
      .send({ email: user.email, password });

    expect([423, 429]).toContain(correctWhileLocked.status);

    const lockoutAudit = await prisma.auditLog.findFirst({
      where: { userId: user.id, event: 'lockout' },
    });
    expect(lockoutAudit).not.toBeNull();
  });
});

describe('rate limiting and health', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    await resetDatabase();
    vi.spyOn(mailer, 'sendVerificationEmail').mockResolvedValue(undefined);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('returns 429 with Retry-After after the registration limit', async () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const response = await request(app)
        .post('/auth/register')
        .send({
          email: `rate-${attempt}@example.com`,
          password: 'Correct-Horse-Battery-Staple-9',
        });
      expect(response.status).toBe(202);
    }

    const limited = await request(app)
      .post('/auth/register')
      .send({ email: 'rate-4@example.com', password: 'Correct-Horse-Battery-Staple-9' });

    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

    const rateLimitAudit = await prisma.auditLog.findFirst({ where: { event: 'rate_limited' } });
    expect(rateLimitAudit).not.toBeNull();
  });

  it('reports database health', async () => {
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok', db: 'up' });
  });
});
