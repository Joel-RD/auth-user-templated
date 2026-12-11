```
auth-user/
├─ bruno/                       # colección HTTP (Bruno) para pruebas manuales
│  ├─ README.md                 # requisitos, orden de ejecución y variables
│  ├─ environments/Local.bru    # baseUrl, mailboxUrl y credenciales de demo
│  ├─ 00 - Health/              # GET /health
│  ├─ 01 - Registro y sesión/   # register → verify → refresh → login → logout
│  ├─ 02 - Two-factor/          # enroll, confirm, verify, disable y rotación
│  ├─ 03 - Passwords/           # change, forgot y reset
│  └─ 99 - Negativos (opcional)/ # validaciones, 401/403/423/429
├─ src/
│  ├─ server.ts                 # bootstrap HTTP
│  ├─ app.ts                    # express app, middlewares globales, montaje de routers
│  ├─ config/env.ts             # validación de env con Zod; fail-fast
│  ├─ lib/
│  │  ├─ prisma.ts              # cliente Prisma (singleton)
│  │  ├─ password.ts            # argon2id hash/verify + dummy hash
│  │  ├─ token.ts               # generación/hash de tokens opacos + JWT firmado
│  │  ├─ crypto.ts              # AES-GCM para secreto TOTP, HMAC para códigos
│  │  ├─ totp.ts                # verificación TOTP con anti-replay
│  │  └─ cookie.ts              # opciones de cookie de refresh
│  ├─ middlewares/
│  │  ├─ validate.ts            # middleware Zod (body/query/params)
│  │  ├─ authenticate.ts        # guard de JWT access → req.user
│  │  ├─ rate-limit.ts          # ventanas fijas en Postgres
│  │  └─ error-handler.ts       # mapping de errores a { code, message, details? }
│  ├─ modules/
│  │  ├─ users/                 # modelo, repositorio, /me
│  │  ├─ auth/                  # register, verify-email, login, refresh, logout
│  │  ├─ passwords/             # forgot, reset, change
│  │  ├─ two-factor/            # enroll, confirm, verify, disable, recovery codes
│  │  ├─ email/                 # interfaz Mailer + transport consola + SMTP
│  │  ├─ security/              # audit log, rate limit store
│  │  └─ health/                # /health con chequeo de DB
│  └─ types/                    # tipos compartidos, augment de Request
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts
├─ tests/
│  ├─ integration/
│  ├─ unit/
│  └─ helpers/                  # DB reset, factory de usuarios, cookies
├─ docs/
│  ├─ openapi.yaml
│  └─ integration.md            # cómo copiar los módulos a otro proyecto
├─ .env.example
├─ tsconfig.json
├─ package.json
└─ README.md
```


