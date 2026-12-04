import { prisma } from '../../lib/prisma.js';

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
  windowStart: Date;
  resetAt: Date;
}

interface BucketRow {
  count: number;
  windowStart: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function consumeRateLimit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const now = Date.now();
  const windowStartMs = Math.floor(now / windowMs) * windowMs;
  const windowStart = new Date(windowStartMs);
  const nowDate = new Date(now);
  const resetAt = new Date(windowStartMs + windowMs);

  const rows = await prisma.$queryRaw<BucketRow[]>`
    INSERT INTO "RateLimitBucket" ("key", "windowStart", "count", "updatedAt")
    VALUES (${key}, ${windowStart}, 1, ${nowDate})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimitBucket"."windowStart" < ${windowStart} THEN 1
        ELSE "RateLimitBucket"."count" + 1
      END,
      "windowStart" = CASE
        WHEN "RateLimitBucket"."windowStart" < ${windowStart} THEN ${windowStart}
        ELSE "RateLimitBucket"."windowStart"
      END,
      "updatedAt" = ${nowDate}
    RETURNING "count", "windowStart"
  `;

  const row = rows[0];
  const count = row?.count ?? 1;
  const actualWindowStart = row?.windowStart ?? windowStart;

  // Lazy cleanup: avoid an extra write on every request.
  if (Math.random() < 0.05) {
    void prisma.rateLimitBucket
      .deleteMany({ where: { updatedAt: { lt: new Date(now - DAY_MS) } } })
      .catch(() => undefined);
  }

  return {
    allowed: count <= limit,
    count,
    limit,
    retryAfterSeconds: Math.max(1, Math.ceil((actualWindowStart.getTime() + windowMs - now) / 1000)),
    windowStart: actualWindowStart,
    resetAt,
  };
}

export async function clearRateLimit(key: string): Promise<void> {
  await prisma.rateLimitBucket.deleteMany({ where: { key } });
}
