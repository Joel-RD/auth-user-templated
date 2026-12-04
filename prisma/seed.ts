import 'dotenv/config';
import { hashPassword } from '../src/lib/password.js';
import { prisma } from '../src/lib/prisma.js';

async function main(): Promise<void> {
  const email = (process.env.SEED_EMAIL ?? 'demo@example.com').trim().toLowerCase();
  const password = process.env.SEED_PASSWORD ?? 'Demo-Correct-Horse-9';
  const passwordHash = await hashPassword(password);
  const now = new Date();

  const user = await prisma.user.upsert({
    where: { email },
    update: {
      passwordHash,
      emailVerifiedAt: now,
      status: 'ACTIVE',
      twoFactorEnabled: false,
      twoFactorSecret: null,
      twoFactorLastUsedStep: null,
      failedAttempts: 0,
      lockoutLevel: 0,
      lockedUntil: null,
    },
    create: {
      email,
      passwordHash,
      emailVerifiedAt: now,
      status: 'ACTIVE',
    },
  });

  console.log('Seed complete.');
  console.log(`  id:       ${user.id}`);
  console.log(`  email:    ${email}`);
  console.log(`  password: ${password}`);
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
