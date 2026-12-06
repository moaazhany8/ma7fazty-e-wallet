# MA7fazty acceptance TODO

## Done

- [x] Connected transfer, withdrawal, bill, transaction history, linked-bank, notification, security, identity, and admin UI states.
- [x] Transfer atomicity, ownership checks, positive amounts, integer minor units, idempotency, ledger, and notifications.
- [x] Withdrawal/bill review state with reserved funds and success/failed/cancelled transition logic.
- [x] Top-up pending gate requiring verified provider settlement before credit.
- [x] OTP expiry, attempt limit, hashing, and one-time consumption.
- [x] Database migration with reserved balance and non-negative amount/balance checks.
- [x] README, local setup, implementation status, route manifest, and vulnerability report.
- [x] `pnpm check`, `pnpm test`, `pnpm build`, local health check, and route-manifest check.
- [x] OWASP ZAP 2.17.0 local production-mode scan with HTML report, remediation, and retest evidence.

## Remaining production work

- [ ] Supply a real signed payment/bank/biller provider integration and reconciliation worker.
- [ ] Add disposable-MySQL integration tests for ownership bypass, idempotency races, concurrent transfers, reservation invariants, provider failure, and admin authorization.
- [ ] Bind active-session records to signed JWT session IDs and enforce refresh/revocation on every request.
- [ ] Connect OTP to an approved delivery provider; remove development-only OTP disclosure from production configuration.
- [ ] Add self-managed credentials only if required, with Argon2id, recovery tokens, rotation, and breach/rate-limit controls.
- [ ] Run authenticated OWASP ZAP or Burp against Preview with non-admin and admin accounts and retest deployment-specific findings.
- [ ] Configure production database, backups, monitoring, WAF/rate limits, KYC, and incident response.
