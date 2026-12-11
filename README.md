# auth-user

Scaffold reutilizable de autenticación para APIs Node.js. Incluye registro con
verificación de email, login con bloqueo por intentos, sesiones con refresh
rotatorio, recuperación y cambio de contraseña, y segundo factor TOTP con
códigos de respaldo. Arranca **sin Docker**: solo necesita una PostgreSQL
accesible por `DATABASE_URL`.

## Stack

- Node.js 20.11+ / TypeScript (ESM)
- Express 5
- Zod
- Prisma + PostgreSQL
- Argon2id (`@node-rs/argon2`)
- JWT firmado con `jose` + refresh tokens opacos hasheados
- Vitest + Supertest
- Bruno (colección HTTP manual en `bruno/`, sin dependencia en `package.json`)

## Puesta en marcha

```bash
npm install
cp .env.example .env
```

Genera los secretos y edítalos en `.env`:

```bash
openssl rand -hex 32   # JWT_ACCESS_SECRET
openssl rand -hex 32   # TOKEN_PEPPER
openssl rand -hex 32   # TOTP_ENCRYPTION_KEY
```

Define `DATABASE_URL` (y `TEST_DATABASE_URL` si vas a ejecutar tests), aplica
la migración y crea el usuario de ejemplo:

```bash
npm run migrate
npm run seed
npm run dev
```

El seed imprime las credenciales de `demo@example.com` (configurables con
`SEED_EMAIL` / `SEED_PASSWORD`). Con `npm run dev` la API escucha en
`http://localhost:3000`.

> Si tu PostgreSQL local usa autenticación por socket (peer), Prisma acepta una
> URL como
> `postgresql://usuario@localhost/auth_template?host=/var/run/postgresql&schema=public`.

## Variables de entorno

La configuración se valida con Zod al arrancar; si falta algo o es inválido, el
proceso termina con un mensaje claro.

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test` o `production`. |
| `PORT` | `3000` | Puerto HTTP. |
| `APP_URL` | `http://localhost:3000` | Base para enlaces en emails. |
| `CORS_ORIGINS` | vacío | Lista separada por comas; vacío desactiva CORS. |
| `TRUST_PROXY` | `false` | `true`, `false` o número de saltos. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `silent`. |
| `DATABASE_URL` | — | PostgreSQL de la aplicación. |
| `TEST_DATABASE_URL` | — | PostgreSQL desechable para tests. |
| `JWT_ACCESS_SECRET` | — | Clave HS256, mínimo 32 caracteres. |
| `TOKEN_PEPPER` | — | Pepper HMAC para tokens y códigos, mínimo 32 caracteres. |
| `TOTP_ENCRYPTION_KEY` | — | 32 bytes en hex (64 caracteres) para AES-256-GCM. |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Vida del access token. |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | Vida del refresh token. |
| `REFRESH_COOKIE_NAME` | `refresh_token` | Nombre de la cookie. |
| `COOKIE_SECURE` | `true` en producción | Fuerza el flag `Secure`. |
| `COOKIE_DOMAIN` | — | Dominio opcional de la cookie. |
| `REQUIRE_EMAIL_VERIFICATION` | `true` | Exige email verificado para login. |
| `EMAIL_TOKEN_TTL_MINUTES` | `1440` | Vida del token de verificación. |
| `RESET_TOKEN_TTL_MINUTES` | `30` | Vida del token de reset. |
| `TWO_FACTOR_CHALLENGE_TTL_SECONDS` | `300` | Vida del challenge de 2FA. |
| `TWO_FACTOR_ISSUER` | `auth-user` | Emisor mostrado en el autenticador. |
| `MAX_LOGIN_ATTEMPTS` | `5` | Fallos antes del bloqueo. |
| `LOCKOUT_MINUTES` | `15` | Base del bloqueo (15 → 30 → 60). |
| `MAIL_TRANSPORT` | `console` | `console` (desarrollo) o `smtp`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | — | Servidor SMTP. |
| `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | — | Credenciales y remitente. |

En producción `MAIL_TRANSPORT=console` está prohibido y `SMTP_HOST` /
`SMTP_FROM` son obligatorios.

### Email local con MailDev

`npm run mail` levanta [MailDev](https://github.com/maildev/maildev) (incluido
como `devDependency`): SMTP en `127.0.0.1:1025` y buzón web en
`http://localhost:1080`.

```bash
npm run mail   # terminal 1: SMTP 1025 + UI 1080
npm run dev    # terminal 2
```

Para usarlo, en `.env` pon `MAIL_TRANSPORT=smtp`, `SMTP_HOST=127.0.0.1`,
`SMTP_PORT=1025`, `SMTP_SECURE=false` y deja `SMTP_USER` / `SMTP_PASS` vacíos
(MailDev no pide auth ni TLS). Reinicia `npm run dev` tras cambiar `.env`,
porque se lee al arrancar.

El correo de verificación o reset aparece en el buzón web. Como esta API no
sirve páginas, el enlace del email no abre nada: copia el `token` desde
MailDev y envíalo a `POST /auth/verify-email` o `POST /auth/password/reset`.

## API

| Método | Ruta | Respuesta |
| --- | --- | --- |
| `POST` | `/auth/register` | `202` genérico; crea usuario `UNVERIFIED` y envía token. |
| `POST` | `/auth/verify-email` | `200` `{ accessToken, user }` + cookie de refresh. |
| `POST` | `/auth/resend-verification` | `202` genérico; cooldown de 60 s por cuenta. |
| `POST` | `/auth/login` | `200` sesión **o** `{ requires2fa, challengeToken }`. |
| `POST` | `/auth/refresh` | `200` `{ accessToken }` + cookie rotada. |
| `POST` | `/auth/logout` | `204`; revoca la familia y limpia la cookie. |
| `GET` | `/auth/me` | `200` `{ user }`. |
| `POST` | `/auth/2fa/enroll` | `200` `{ secret, otpauthUri }` (requiere sesión). |
| `POST` | `/auth/2fa/confirm` | `200` `{ recoveryCodes }` (única vez). |
| `POST` | `/auth/2fa/verify` | `200` sesión; acepta TOTP o código de respaldo. |
| `POST` | `/auth/2fa/disable` | `204`; requiere password + código. |
| `POST` | `/auth/2fa/recovery-codes/regenerate` | `200` códigos nuevos. |
| `POST` | `/auth/password/forgot` | `202` genérico. |
| `POST` | `/auth/password/reset` | `204`; revoca sesiones, conserva 2FA. |
| `POST` | `/auth/password/change` | `204`; revoca todas las sesiones. |
| `GET` | `/health` | `200` `{ status: 'ok', db: 'up' }`. |

El contrato completo está en [`docs/openapi.yaml`](docs/openapi.yaml).

### Errores

Todas las respuestas de error tienen la forma:

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Request validation failed",
  "details": [{ "path": "password", "message": "Password must be at least 12 characters" }]
}
```

Códigos principales: `VALIDATION_ERROR`, `INVALID_CREDENTIALS`,
`VERIFICATION_REQUIRED`, `ACCOUNT_LOCKED`, `RATE_LIMITED`, `INVALID_TOKEN`,
`TOKEN_EXPIRED`, `INVALID_2FA_CODE`, `CHALLENGE_EXPIRED`, `WEAK_PASSWORD`,
`TWO_FACTOR_ALREADY_ENABLED`, `TWO_FACTOR_NOT_ENROLLED`,
`TWO_FACTOR_NOT_ENABLED`, `UNAUTHORIZED`. Los `429` incluyen `Retry-After`.

### Cookies y sesiones

- Access token JWT en `Authorization: Bearer <token>` (~15 min).
- Refresh token opaco en cookie `httpOnly`, `SameSite=Lax`, `Path=/auth`,
  `Secure` en producción y `Max-Age` igual a su expiración.
- Cada refresh rota el token. Si un token ya rotado se reutiliza, se revoca toda
  la familia (detección de robo).
- `logout`, `password/reset` y `password/change` revocan sesiones. `reset`
  **no** desactiva 2FA.

## Seguridad implementada

- Argon2id con parámetros OWASP y verificación dummy para emails inexistentes.
- Respuestas genéricas en registro, reenvío y forgot para no enumerar cuentas.
- Bloqueo escalado tras fallos de login y rate limiting en PostgreSQL
  (ventanas fijas, upsert atómico, limpieza lazy) compartido entre instancias.
- Tokens y códigos de respaldo hasheados con HMAC-SHA256 y pepper; secretos TOTP
  cifrados con AES-256-GCM y IV único.
- TOTP SHA1, 6 dígitos, 30 s, ventana ±1, anti-replay por `timeStep` y challenge
  de un solo uso que no sirve como access token.
- Auditoría sin PII (`register`, `login_ok`, `login_fail`, `lockout`, `2fa_*`,
  `password_*`, `rate_limited`, etc.).
- `helmet`, CORS configurable, límite de body y manejo centralizado de errores.

## Scripts

| Script | Acción |
| --- | --- |
| `npm run dev` | Servidor con recarga (`tsx watch`). |
| `npm run build` / `npm start` | Compila a `dist/` y ejecuta. |
| `npm run typecheck` | Chequeo de tipos sin emitir. |
| `npm run generate` | Genera el cliente Prisma. |
| `npm run migrate` | Aplica migraciones (`prisma migrate deploy`). |
| `npm run migrate:dev` | Crea migraciones en desarrollo. |
| `npm run db:push` | Sincroniza el esquema sin migración. |
| `npm run seed` | Crea/actualiza el usuario de ejemplo. |
| `npm run mail` | MailDev local: SMTP en `1025` y buzón web en `1080`. |
| `npm test` | Migra la DB de test y ejecuta Vitest. |
| `npm run test:watch` | Vitest en modo watch. |

## Tests

```bash
# TEST_DATABASE_URL debe apuntar a una base desechable
npm test
```

El setup global aplica `prisma migrate deploy` sobre `TEST_DATABASE_URL`; cada
test trunca las tablas. Hay unitarios de password, cripto, TOTP, tokens y Zod, e
integración de registro, verificación, login, lockout, rate limit, rotación y
reuso de refresh, 2FA (incluido anti-replay y códigos de respaldo) y passwords.

`npm test` valida la lógica con Supertest; para ejercitar la API real por HTTP
está la colección de [Bruno](#pruebas-manuales-con-bruno).

## Pruebas manuales con Bruno

La carpeta [`bruno/`](bruno/README.md) contiene una colección HTTP que recorre el
flujo completo (registro, verificación, sesiones, contraseñas y 2FA) más casos
negativos. Complementa a Vitest: sirve para validar la API real contra PostgreSQL
y MailDev.

Requisitos: `npm run migrate`, `npm run seed`, `npm run mail` y `npm run dev`,
con `MAIL_TRANSPORT=smtp` y `COOKIE_SECURE=false` en `.env`.

- **App de Bruno**: abrir `bruno/`, seleccionar el entorno `Local` y ejecutar la
  colección con el Collection Runner (o request por request en orden).
- **CLI**: `cd bruno && npx @usebruno/cli@latest run --env Local`.

La colección genera un email único por corrida y extrae los tokens desde
MailDev, así que puede repetirse sin limpiar la base. Variables, orden de
ejecución y límites están documentados en [`bruno/README.md`](bruno/README.md).

## Estructura

```
bruno/             # colección HTTP (Bruno) y su README
src/
├─ server.ts / app.ts
├─ config/env.ts
├─ lib/            # prisma, password, token, crypto, totp, cookie, logger
├─ middlewares/    # validate, authenticate, rate-limit, error-handler
├─ modules/
│  ├─ auth/        # register, verify, login, refresh, logout, sesiones
│  ├─ two-factor/  # enroll, confirm, verify, disable, recovery codes
│  ├─ passwords/   # forgot, reset, change
│  ├─ users/       # repositorio y /me
│  ├─ email/       # interfaz Mailer + consola + SMTP
│  ├─ security/    # auditoría y store de rate limit
│  └─ health/
└─ types/
prisma/            # schema, migraciones y seed
tests/             # unit, integration y helpers
docs/              # OpenAPI e integración
```

Para copiar los módulos a otra API, sigue
[`docs/integration.md`](docs/integration.md).

## Fuera de alcance

OAuth/social login, passkeys/WebAuthn, roles/RBAC, multi-tenancy, panel de
administración, billing y rotación automática de claves.
