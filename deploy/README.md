# ZiPromt — деплой на своём сервере

## Требования

- Node.js 20+
- PostgreSQL 14+

## Структура

```
deploy/
├── index.mjs        — Node.js сервер (API + фронтенд)
├── client/          — собранный React-фронтенд
├── package.json
├── .env.example
└── README.md
```

## Шаг 1 — База данных

Применить схему можно двумя способами:

### Вариант A — drizzle-kit push (рекомендуется)

В вашем dev-окружении (где есть исходники):

```bash
DATABASE_URL=postgres://user:password@your-server/zipromt \
  pnpm --filter @workspace/db run push
```

### Вариант B — ручной SQL

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE subscription_status AS ENUM ('free', 'active', 'expired');
CREATE TYPE payment_status     AS ENUM ('pending', 'success', 'fail', 'refunded');

CREATE TABLE IF NOT EXISTS users (
  id                          VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  email                       VARCHAR UNIQUE NOT NULL,
  password_hash               VARCHAR NOT NULL,
  first_name                  VARCHAR,
  last_name                   VARCHAR,
  profile_image_url           VARCHAR,
  translations_used           INTEGER NOT NULL DEFAULT 0,
  translations_limit          INTEGER NOT NULL DEFAULT 150,
  subscription_status         subscription_status NOT NULL DEFAULT 'free',
  subscription_expires_at     TIMESTAMPTZ,
  is_admin                    BOOLEAN NOT NULL DEFAULT false,
  email_verified              BOOLEAN NOT NULL DEFAULT false,
  auto_renew                  BOOLEAN NOT NULL DEFAULT false,
  subscription_plan           VARCHAR,
  rebill_key                  VARCHAR,
  email_verification_token    VARCHAR,
  email_verification_expires  TIMESTAMPTZ,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id               VARCHAR PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          VARCHAR NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id         VARCHAR NOT NULL UNIQUE,
  amount           INTEGER NOT NULL,
  currency         VARCHAR NOT NULL DEFAULT 'RUB',
  status           payment_status NOT NULL DEFAULT 'pending',
  plan             VARCHAR NOT NULL DEFAULT 'monthly',
  tbank_payment_id VARCHAR,
  payment_url      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS IDX_payments_user_id  ON payments(user_id);
CREATE INDEX IF NOT EXISTS IDX_payments_order_id ON payments(order_id);
CREATE INDEX IF NOT EXISTS IDX_payments_status   ON payments(status);

CREATE TABLE IF NOT EXISTS app_settings (
  key        VARCHAR PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## Шаг 2 — Переменные окружения

```bash
cp .env.example .env
nano .env   # заполните DATABASE_URL, JWT_SECRET, RESEND_API_KEY
```

## Шаг 3 — Запуск

```bash
node index.mjs
# или через dotenv:
# node --env-file=.env index.mjs
```

Сервер запускается на порту 3000 (или `PORT` из .env).
Фронтенд и API доступны на одном порту: http://localhost:3000/

## Nginx (рекомендуется)

```nginx
server {
    listen 80;
    server_name zipromt.ru www.zipromt.ru;
    return 301 https://\$host\$request_uri;
}

server {
    listen 443 ssl;
    server_name zipromt.ru www.zipromt.ru;

    ssl_certificate     /etc/letsencrypt/live/zipromt.ru/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/zipromt.ru/privkey.pem;

    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              \$host;
        proxy_set_header   X-Real-IP         \$remote_addr;
        proxy_set_header   X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto \$scheme;
    }
}
```

## Systemd (автозапуск при старте сервера)

```ini
[Unit]
Description=ZiPromt Server
After=network.target postgresql.service

[Service]
WorkingDirectory=/opt/zipromt
ExecStart=/usr/bin/node --env-file=.env index.mjs
Restart=always
RestartSec=5
User=www-data
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

```bash
sudo cp zipromt.service /etc/systemd/system/
sudo systemctl enable --now zipromt
sudo journalctl -u zipromt -f   # логи
```

## Обновление расширения после переноса

В файле `artifacts/extension/background.js` значение `DEFAULT_API_BASE`
должно указывать на ваш домен:

```js
const DEFAULT_API_BASE = 'https://zipromt.ru';
```
