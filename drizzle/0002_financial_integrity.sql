ALTER TABLE `wallets` ADD `reservedMinor` int NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE `otpChallenges` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `purpose` enum('two_factor','password_recovery','sensitive_action') NOT NULL,
  `codeHash` varchar(128) NOT NULL,
  `attempts` int NOT NULL DEFAULT 0,
  `maxAttempts` int NOT NULL DEFAULT 5,
  `expiresAt` datetime NOT NULL,
  `consumedAt` datetime,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `otpChallenges_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `otp_owner_idx` ON `otpChallenges` (`userId`,`createdAt`);
--> statement-breakpoint
ALTER TABLE `wallets` ADD CONSTRAINT `wallet_balance_non_negative` CHECK (`balanceMinor` >= 0);
--> statement-breakpoint
ALTER TABLE `wallets` ADD CONSTRAINT `wallet_reserved_non_negative` CHECK (`reservedMinor` >= 0);
--> statement-breakpoint
ALTER TABLE `transactions` ADD CONSTRAINT `transaction_amount_positive` CHECK (`amountMinor` > 0);
--> statement-breakpoint
ALTER TABLE `transactions` ADD CONSTRAINT `transaction_fee_non_negative` CHECK (`feeMinor` >= 0);
--> statement-breakpoint
ALTER TABLE `ledgerEntries` ADD CONSTRAINT `ledger_amount_positive` CHECK (`amountMinor` > 0);
--> statement-breakpoint
ALTER TABLE `ledgerEntries` ADD CONSTRAINT `ledger_balance_non_negative` CHECK (`balanceAfterMinor` >= 0);
