# Integrar los módulos en otra API

El scaffold está pensado para copiarse por módulos, no para acoplarse a
`app.ts`. Cada módulo expone un `router`, un `service` y sus esquemas Zod; no
importa nada de otro módulo salvo lo indicado en la tabla de dependencias.

## 1. Dependencias

```bash
npm install express@^5 zod @prisma/client @node-rs/argon2 jose cookie-parser \
  helmet cors dotenv nodemailer
npm install -D prisma typescript tsx @types/express @types/node \
  @types/cookie-parser @types/cors @types/nodemailer
```

El proyecto base usa ESM (`"type": "module"`) y `moduleResolution: "NodeNext"`.
Si tu API es CommonJS puedes mantener el código, pero tendrás que ajustar los
imports relativos (quitar el `.js`) y revisar `jose`/`@node-rs/argon2`.

## 2. Variables de entorno

Copia el bloque relevante de `.env.example`:

```dotenv
DATABASE_URL=postgresql://...
JWT_ACCESS_SECRET=...          # >= 32 caracteres
TOKEN_PEPPER=...               # >= 32 caracteres
TOTP_ENCRYPTION_KEY=...         # 64 hex = 32 bytes
ACCESS_TOKEN_TTL_SECONDS=900
REFRESH_TOKEN_TTL_DAYS=30
REFRESH_COOKIE_NAME=refresh_token
COOKIE_SECURE=false
REQUIRE_EMAIL_VERIFICATION=true
EMAIL_TOKEN_TTL_MINUTES=1440
RESET_TOKEN_TTL_MINUTES=30
TWO_FACTOR_CHALLENGE_TTL_SECONDS=300
TWO_FACTOR_ISSUER=mi-app
MAX_LOGIN_ATTEMPTS=5
LOCKOUT_MINUTES=15
MAIL_TRANSPORT=console
APP_URL=http://localhost:3000
```

Genera los secretos con `openssl rand -hex 32`. No reutilices el pepper entre
aplicaciones ni guardes secretos en el repositorio. En producción usa
`MAIL_TRANSPORT=smtp` (la validación de entorno impide `console`).

## 3. Esquema Prisma

Copia de `prisma/schema.prisma`:

- Enums `UserStatus` y `EmailTokenType`.
- Modelos `User`, `RefreshToken`, `EmailToken`, `TwoFactorChallenge`,
  `RecoveryCode`, `AuditLog` y `RateLimitBucket`.
- Relaciones e índices tal cual. `RateLimitBucket` usa `key` como `@id`.

Después:

```bash
npx prisma migrate dev --name add_auth
```

Si tu `User` ya existe, añade solo los campos que falten (`passwordHash`,
`emailVerifiedAt`, `status`, `twoFactorEnabled`, `twoFactorSecret`,
`twoFactorLastUsedStep`, `failedAttempts`, `lockoutLevel`, `lockedUntil`) y crea
las tablas auxiliares. `twoFactorLastUsedStep` es imprescindible para el
anti-replay de TOTP.

## 4. Código compartido

Copia estas carpetas completas:

```
src/config/env.ts            # o fusiona las variables en tu config
src/lib/
  prisma.ts
  password.ts
  token.ts
  crypto.ts
  totp.ts
  cookie.ts
  logger.ts                  # sustituible por pino/winston
  errors.ts
src/middlewares/
  validate.ts
  authenticate.ts
  rate-limit.ts
  error-handler.ts
src/types/express.d.ts
src/modules/security/
src/modules/email/
```

`src/types/express.d.ts` aumenta `Express.Request` con `user` y `validated`. Si
tu proyecto ya tiene un guard propio, adapta `authenticate.ts` para cargar el
usuario y respetar `REQUIRE_EMAIL_VERIFICATION`.

## 5. Módulos y dependencias

| Módulo | Archivos | Depende de |
| --- | --- | --- |
| `health` | `health.routes.ts` | `lib/prisma` |
| `users` | `users.service.ts`, `users.routes.ts` | `lib/prisma`, `authenticate` |
| `email` | `mailer.ts` | `config/env`, `lib/logger`, `nodemailer` |
| `security` | `audit.service.ts`, `rate-limit.service.ts` | `lib/prisma`, `lib/logger` |
| `auth` | `auth.schemas.ts`, `email-token.service.ts`, `session.service.ts`, `auth.service.ts`, `auth.routes.ts` | `users`, `email`, `security`, `lib/*`, middlewares |
| `passwords` | `passwords.schemas.ts`, `passwords.service.ts`, `passwords.routes.ts` | `auth/email-token.service`, `users`, `email`, `security` |
| `two-factor` | `two-factor.schemas.ts`, `two-factor.service.ts`, `two-factor.routes.ts` | `auth/session.service`, `users`, `security`, `lib/totp`, `lib/crypto` |

Orden recomendado de copia: `security` → `email` → `users` → `auth` →
`passwords` → `two-factor` → `health`.

## 6. Montaje en Express

Respeta el orden y los prefijos; la cookie de refresh está limitada a `/auth`:

```ts
import cookieParser from 'cookie-parser';
import express from 'express';
import { authRouter } from './modules/auth/auth.routes.js';
import { passwordsRouter } from './modules/passwords/passwords.routes.js';
import { twoFactorRouter } from './modules/two-factor/two-factor.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';

const app = express();
app.set('trust proxy', env.TRUST_PROXY);
app.use(express.json({ limit: '16kb' }));
app.use(cookieParser());

app.use('/health', healthRouter);
app.use('/auth/2fa', twoFactorRouter);
app.use('/auth/password', passwordsRouter);
app.use('/auth', authRouter);
app.use('/auth', usersRouter);

app.use(notFoundHandler);
app.use(errorHandler);
```

Express 5 propaga automáticamente los rechazos de handlers `async`; no hace
falta `express-async-errors`. El `errorHandler` debe ir al final.

## 7. Email

`src/modules/email/mailer.ts` define la interfaz `Mailer` y dos transportes:

- `ConsoleMailer`: imprime URL y token en logs (solo desarrollo).
- `SmtpMailer`: usa `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
  `SMTP_PASS` y `SMTP_FROM`.

Si tu proyecto ya tiene un servicio de email, reemplaza el objeto exportado
`mailer` por tu implementación de `Mailer`. Los servicios llaman a
`mailer.sendVerificationEmail`, `sendPasswordResetEmail` y
`sendPasswordChangedEmail`, siempre a través de `sendMailSafely`, que registra el
fallo sin romper la transición de estado.

En tests puedes interceptarlo:

```ts
vi.spyOn(mailer, 'sendVerificationEmail').mockImplementation(async ({ token }) => {
  capturedToken = token;
});
```

## 8. Base de datos y tests

El `RateLimitBucket` necesita PostgreSQL: el store usa
`INSERT ... ON CONFLICT DO UPDATE` para ser atómico entre instancias. No lo
sustituyas por memoria si vas a escalar horizontalmente.

Para tests:

1. Define `TEST_DATABASE_URL` apuntando a una base desechable.
2. Aplica migraciones antes de la suite (`prisma migrate deploy`).
3. Trunca las tablas entre tests (ver `tests/helpers/db.ts`).
4. Copia `tests/unit` y `tests/integration` como punto de partida; los tests
   asumen `NODE_ENV=test` y `MAIL_TRANSPORT=console`.
5. Opcional: copia `bruno/` y ajusta `baseUrl` y `mailboxUrl` en
   `bruno/environments/Local.bru` para recorrer los mismos flujos contra la API
   integrada. Necesita MailDev (`npm run mail`) y `REQUIRE_EMAIL_VERIFICATION=true`.

## 9. Checklist de integración

- [ ] Migración aplicada y cliente Prisma regenerado.
- [ ] Secretos distintos por entorno y `TOTP_ENCRYPTION_KEY` de 64 hex.
- [ ] `MAIL_TRANSPORT=smtp` en producción.
- [ ] `trust proxy` configurado si hay reverse proxy (IP real para rate limit).
- [ ] CORS restringido a orígenes reales; `credentials: true` si el frontend
      envía la cookie de refresh.
- [ ] `COOKIE_SECURE=true` en producción (o `NODE_ENV=production`).
- [ ] `errorHandler` montado al final.
- [ ] Colección Bruno ejecutada contra la API integrada (flujos y negativos).
- [ ] Tests de rotación/reuso de refresh y anti-replay de TOTP en verde.
