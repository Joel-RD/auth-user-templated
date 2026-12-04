import 'dotenv/config';

// Must run before any application module imports src/config/env.ts.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.MAIL_TRANSPORT = 'console';
process.env.REQUIRE_EMAIL_VERIFICATION = process.env.REQUIRE_EMAIL_VERIFICATION ?? 'true';

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is required to run tests');
}

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
