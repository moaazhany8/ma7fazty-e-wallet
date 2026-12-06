# MA7fazty E-Wallet

MA7fazty is a React / Express / tRPC / Drizzle / MySQL e-wallet implementation with a dark MA7fazty UI and explicit separation between development behavior and production financial controls.

## Implemented in this task

- Connected dashboard flows for transfer, withdrawal, bill payment, history/details, linked-bank add/verification, notifications, security/2FA, identity review, and admin overview.
- Integer minor-unit amounts, EGP wallet currency, idempotency uniqueness, ownership checks, atomic transfers, double-entry ledger rows, notification records, audit events, and non-negative database checks.
- Reservation accounting for withdrawals and bills: available balance is `balanceMinor - reservedMinor`; failed/cancelled provider outcomes release reservations.
- Top-up credits are impossible from browser input alone. A top-up stays pending until an authorized provider settlement transition includes both `providerVerified: true` and a provider reference.
- OTP challenge storage with SHA-256 hashes, five-minute expiry, five-attempt limit, one-time consumption, and development-only code display for local testing.
- Admin-only transaction state transitions and role-protected admin overview.

## Run locally

```bash
pnpm install
cp .env.example .env
# set DATABASE_URL to a development MySQL database
pnpm db:migrate
pnpm dev
```

Open `http://localhost:3000`; local development login is available at `/api/dev-login` when `NODE_ENV=development`. Health: `GET /api/health`.

## Verification commands

```bash
pnpm check
pnpm test
pnpm build
pnpm db:migrate
```

`pnpm db:migrate` requires a reachable `DATABASE_URL`; do not point it at production data during testing.

## Production blockers

This repository does not claim a live card, bank, biller, KYC, OTP-delivery, or real-money provider integration. Before production use, configure a signed provider webhook/reconciliation service, managed authentication and delivery channel, KYC vendor, rate limiting/WAF, backup/restore, operational monitoring, and a separate production database. The local login and development OTP display are never production controls.
