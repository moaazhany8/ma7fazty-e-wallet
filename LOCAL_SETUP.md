# MA7fazty local setup

## Requirements

- Node.js 20+
- pnpm 10+
- MySQL 8 or MariaDB in an isolated development database

## Setup

```bash
pnpm install
cp .env.example .env
# set DATABASE_URL, for example:
# DATABASE_URL=mysql://root:password@127.0.0.1:3306/ma7fazty
pnpm db:migrate
pnpm dev
```

Open `http://localhost:3000`. In development, **Log in to wallet** uses the local-only `/api/dev-login`. Do not enable that route in a production build. Health is available at `http://localhost:3000/api/health`.

## Financial safety

The browser can create pending top-up requests but cannot credit a wallet. Top-up success requires a server-side/provider-verified transition. Withdrawals and bill payments reserve funds until an authorized provider transition succeeds, fails, or is cancelled. Use fake data and an isolated database for tests.

## Checks

```bash
pnpm check
pnpm test
pnpm build
pnpm db:migrate
```
