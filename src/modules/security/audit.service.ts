import type { Prisma } from '@prisma/client';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';

export type AuditEvent =
  | 'register'
  | 'verify_email'
  | 'login_ok'
  | 'login_fail'
  | 'lockout'
  | 'logout'
  | 'refresh_reuse'
  | '2fa_enrolled'
  | '2fa_verified'
  | 'recovery_code_used'
  | '2fa_disabled'
  | 'password_reset'
  | 'password_changed'
  | 'rate_limited';

export interface AuditContext {
  userId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

export async function audit(event: AuditEvent, context: AuditContext = {}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: context.userId ?? null,
        event,
        ip: context.ip ?? null,
        userAgent: context.userAgent ?? null,
        metadata: context.metadata ? (context.metadata as Prisma.InputJsonValue) : undefined,
      },
    });
  } catch (error) {
    // Auditing must never break the request path.
    logger.error({ error }, 'Failed to write audit log');
  }
}
