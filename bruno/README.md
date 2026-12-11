# Colección Bruno — auth-user

Colección HTTP para probar manualmente (o por CLI) el flujo completo de la API:
registro, verificación de email, sesiones con refresh rotativo, contraseñas y
TOTP 2FA, más una carpeta de casos negativos.

## Requisitos

- Node.js 20.11+
- PostgreSQL con las migraciones aplicadas
- [Bruno](https://www.usebruno.com/) (app) o el CLI `@usebruno/cli`
- MailDev para capturar los correos de verificación y reset

## Preparación del backend

```bash
npm install
npm run migrate
npm run seed          # crea demo@example.com / Demo-Correct-Horse-9
npm run mail          # MailDev: UI/API http://localhost:1080, SMTP 127.0.0.1:1025
npm run dev           # API en http://localhost:3000
```

El `.env` debe permitir el flujo automatizado:

```env
MAIL_TRANSPORT=smtp
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false
REQUIRE_EMAIL_VERIFICATION=true
COOKIE_SECURE=false
```

`REQUIRE_EMAIL_VERIFICATION=false` rompe los pasos de verificación (el registro
crea la cuenta ya activa y no se envía correo).

Comprobación rápida:

```bash
curl http://localhost:3000/health        # {"status":"ok","db":"up"}
curl http://localhost:1080/api/email     # [] o la lista de correos
```

## Ejecución

### App de Bruno

1. Abrir la carpeta `bruno/`.
2. Seleccionar el entorno **Local**.
3. Ejecutar la colección con el **Collection Runner**, o request por request en
   orden.

### CLI

El CLI exige ejecutarse desde la raíz de la colección:

```bash
cd bruno
npx @usebruno/cli@latest run --env Local
```

No se añade ninguna dependencia al `package.json` del proyecto.

## Cómo funciona la automatización

- **Email único por corrida**: el pre-request de `01 Register` genera
  `bruno.<timestamp>.<random>@example.com`, así la colección se puede repetir
  sin colisiones. El valor queda en la variable runtime `email`.
- **Tokens desde MailDev**: los requests `Mailbox` consultan
  `{{mailboxUrl}}/api/email?sort=desc&limit=50`, filtran por destinatario y
  asunto, y extraen `Verification token:` / `Reset token:` (o `?token=`) del
  cuerpo. El token queda en `verificationToken` / `resetToken`.
- **TOTP sin dependencias**: los pre-request de `Confirm` y `Verify` calculan el
  código con `crypto-js` (incluido en Bruno): Base32 → HMAC-SHA1 → 6 dígitos,
  ventana de 30 s.
  - `Confirm` usa el step actual.
  - `Verify` usa `step + 1` para no reutilizar el step ya consumido por el
    anti-replay del servidor.
  - `Disable 2FA` usa el primer código de recuperación para no esperar otra
    ventana TOTP.
- **Cookies**: Bruno guarda y reenvía automáticamente la cookie de refresh
  (`refreshCookieName`, por defecto `refresh_token`, `Path=/auth`). Los tests de
  reuso de token reemplazan la cookie del jar con `bru.cookies.upsert(...)`.
- **Variables runtime**: `accessToken`, `challengeToken`, `twoFactorSecret`,
  `recoveryCode`, `refreshTokenOld/New`, `lockoutEmail`, etc. Se capturan en el
  tab **Tests** de cada request para máxima compatibilidad.

Si MailDev no está disponible, se puede comentar el request `Mailbox`, copiar el
token desde la consola del servidor (`MAIL_TRANSPORT=console`) o la UI de
MailDev, y pegarlo en la variable correspondiente (`verificationToken`,
`resetToken`, `lockoutVerificationToken`).

## Orden y cobertura

| Carpeta | Contenido |
| --- | --- |
| `00 - Health` | `GET /health` con chequeo de DB. |
| `01 - Registro y sesión` | register → mailbox → verify-email → me → resend → refresh → me → change (password incorrecta) → logout → refresh tras logout → login → refresh → me. |
| `02 - Two-factor` | enroll → confirm inválido → confirm (TOTP) → logout → login con challenge → me con challengeToken → verify inválido → verify (TOTP) → me → regenerate → disable (password + recovery code) → login sin 2FA → rotación de refresh → reuso de token → familia revocada → access token aún válido. |
| `03 - Passwords` | change → refresh revocado → forgot → mailbox → reset → login con password final → me → logout. |
| `99 - Negativos (opcional)` | validaciones 400, credenciales/tokens inválidos 401, ruta protegida sin/mal token, refresh sin cookie, rate limit de forgot, lockout 423, email sin verificar 403. |

Endpoints cubiertos (16): `GET /health`, `POST /auth/register`,
`POST /auth/verify-email`, `POST /auth/resend-verification`, `POST /auth/login`,
`POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`,
`POST /auth/password/forgot`, `POST /auth/password/reset`,
`POST /auth/password/change`, `POST /auth/2fa/enroll`,
`POST /auth/2fa/confirm`, `POST /auth/2fa/verify`,
`POST /auth/2fa/recovery-codes/regenerate`, `POST /auth/2fa/disable`.

Todo error de la API se valida contra el sobre `{ code, message, details? }`.

## Límites y estado

La colección completa consume, por corrida:

- 4 logins de la cuenta principal + 5 intentos del lockout + 1 login sin
  verificar.
- 3 registros por IP (flujo, lockout, sin verificar).
- 2 `forgot` por cuenta/IP y 2 `reset`.

Límites relevantes del servidor:

- `register`: 3/hora por IP.
- `forgot`: 3/hora por IP y 1/15 min por cuenta.
- `login`: 20/15 min por IP y 5/15 min por cuenta.
- `resend-verification`, `verify-email`, `reset`, `password-change`: ventanas
  propias.

Si se repite la colección muchas veces seguidas pueden aparecer `429` o `423`.
Para limpiar el estado local:

```sql
DELETE FROM "RateLimitBucket";
UPDATE "User"
SET "failedAttempts" = 0, "lockoutLevel" = 0, "lockedUntil" = NULL;
```

## Notas

- **Rate limit desactivado**: en algunos checkouts
  `src/middlewares/rate-limit.ts` tiene la comprobación comentada. En ese caso el
  request `99/10 Forgot password - rate limit` recibe `202` en lugar de `429`; el
  test lo detecta, avisa por consola y no falla. Con la comprobación activa
  valida el `429` y las cabeceras `Retry-After` / `X-RateLimit-*`.
- **Reuso de refresh**: `02/14` y `02/15` revocan toda la familia de refresh
  tokens (detección de robo). Son stateful: si se ejecutan aislados sin los pasos
  previos, fallarán por falta de `refreshTokenOld/New`.
- **Access tokens**: revocar la familia de refresh no invalida los JWT de acceso
  ya emitidos; `02/16` documenta ese comportamiento.
- **TOTP**: un mismo código no se puede reutilizar dentro del mismo step de 30 s
  (anti-replay). Si se ejecutan requests sueltos, esperar el siguiente step o
  ajustar el `+1` del script.
- **Lockout**: los intentos fallidos escalan 15 → 30 → 60 min. La carpeta `99`
  bloquea una cuenta propia (`lockoutEmail`), no la del flujo principal.
- Las variables sensibles de la corrida viven solo en runtime; el environment
  versionado contiene únicamente URLs y contraseñas de demo.
