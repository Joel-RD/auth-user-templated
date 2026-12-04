import 'dotenv/config';
import { z } from 'zod';

const booleanFromString = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

const optionalBooleanFromString = z
  .enum(['true', 'false'])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === 'true'));

const trustProxy = z
  .string()
  .default('false')
  .transform((value, ctx) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    const hops = Number(value);
    if (Number.isInteger(hops) && hops >= 0) return hops;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'TRUST_PROXY must be "true", "false" or a non-negative hop count',
    });
    return z.NEVER;
  });

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_URL: z.string().url().default('http://localhost:3000'),
    CORS_ORIGINS: z.string().default(''),
    TRUST_PROXY: trustProxy,
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    TEST_DATABASE_URL: z.string().min(1).optional(),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    TOKEN_PEPPER: z.string().min(32, 'TOKEN_PEPPER must be at least 32 characters'),
    TOTP_ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'TOTP_ENCRYPTION_KEY must be 64 hex characters (32 bytes)'),

    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(30).max(86_400).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
    REFRESH_COOKIE_NAME: z.string().min(1).default('refresh_token'),
    COOKIE_SECURE: optionalBooleanFromString,
    COOKIE_DOMAIN: z
      .string()
      .optional()
      .transform((value) => (value && value.trim() !== '' ? value.trim() : undefined)),

    REQUIRE_EMAIL_VERIFICATION: booleanFromString.default('true'),
    EMAIL_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(10_080).default(1440),
    RESET_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
    TWO_FACTOR_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
    TWO_FACTOR_ISSUER: z.string().min(1).default('auth-user'),

    MAX_LOGIN_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
    LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),

    MAIL_TRANSPORT: z.enum(['console', 'smtp']).default('console'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: booleanFromString.default('false'),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_FROM: z.string().optional(),
  })
  .superRefine((values, ctx) => {
    if (values.NODE_ENV === 'production' && values.MAIL_TRANSPORT === 'console') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MAIL_TRANSPORT'],
        message: 'The console mail transport is not allowed in production; set MAIL_TRANSPORT=smtp',
      });
    }

    if (values.MAIL_TRANSPORT === 'smtp') {
      for (const field of ['SMTP_HOST', 'SMTP_FROM'] as const) {
        if (!values[field]) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field],
            message: `${field} is required when MAIL_TRANSPORT=smtp`,
          });
        }
      }
    }

    if (values.CORS_ORIGINS.trim() !== '') {
      for (const origin of values.CORS_ORIGINS.split(',')) {
        const candidate = origin.trim();
        if (candidate === '') continue;
        try {
          new URL(candidate);
        } catch {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['CORS_ORIGINS'],
            message: `Invalid origin: ${candidate}`,
          });
        }
      }
    }

    if (values.NODE_ENV === 'test' && !values.TEST_DATABASE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['TEST_DATABASE_URL'],
        message: 'TEST_DATABASE_URL is required when NODE_ENV=test',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  }
  process.exit(1);
}

const values = parsed.data;

export const env = Object.freeze({
  ...values,
  COOKIE_SECURE: values.COOKIE_SECURE ?? values.NODE_ENV === 'production',
  CORS_ORIGINS_LIST: values.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== ''),
});

export type Env = typeof env;
