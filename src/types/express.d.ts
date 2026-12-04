import type { User } from '@prisma/client';

declare global {
  namespace Express {
    interface Request {
      user?: User;
      validated?: {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
    }
  }
}

export {};
