import {
  boolean,
  datetime,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  identityStatus: mysqlEnum("identityStatus", ["unverified", "pending", "verified", "rejected"]).default("unverified").notNull(),
  accountStatus: mysqlEnum("accountStatus", ["active", "locked", "suspended"]).default("active").notNull(),
  failedLoginAttempts: int("failedLoginAttempts").default(0).notNull(),
  lockedUntil: datetime("lockedUntil"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const wallets = mysqlTable(
  "wallets",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
	    currency: varchar("currency", { length: 3 }).default("EGP").notNull(),
	    balanceMinor: int("balanceMinor").default(0).notNull(),
	    reservedMinor: int("reservedMinor").default(0).notNull(),
	    status: mysqlEnum("status", ["active", "locked"]).default("active").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    ownerCurrency: uniqueIndex("wallet_owner_currency_idx").on(table.userId, table.currency),
    ownerIdx: index("wallet_owner_idx").on(table.userId),
  })
);

export const bankAccounts = mysqlTable(
  "bankAccounts",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    bankName: varchar("bankName", { length: 120 }).notNull(),
    accountLast4: varchar("accountLast4", { length: 4 }).notNull(),
    accountRef: varchar("accountRef", { length: 128 }).notNull(),
    status: mysqlEnum("status", ["pending", "verified", "failed", "disabled"]).default("pending").notNull(),
    failureCode: varchar("failureCode", { length: 64 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    verifiedAt: datetime("verifiedAt"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    ownerIdx: index("bank_owner_idx").on(table.userId),
    refIdx: uniqueIndex("bank_account_ref_idx").on(table.accountRef),
  })
);

export const transactions = mysqlTable(
  "transactions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    type: mysqlEnum("type", ["transfer", "topup", "withdrawal", "payment", "deposit"]).notNull(),
    status: mysqlEnum("status", ["pending", "review", "success", "failed", "cancelled"]).default("pending").notNull(),
    amountMinor: int("amountMinor").notNull(),
    feeMinor: int("feeMinor").default(0).notNull(),
    currency: varchar("currency", { length: 3 }).default("EGP").notNull(),
    counterpartyName: varchar("counterpartyName", { length: 160 }),
    counterpartyUserId: int("counterpartyUserId"),
    bankAccountId: int("bankAccountId"),
    providerRef: varchar("providerRef", { length: 128 }),
    idempotencyKey: varchar("idempotencyKey", { length: 96 }).notNull(),
    description: varchar("description", { length: 255 }),
    failureCode: varchar("failureCode", { length: 64 }),
    metadata: text("metadata"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    completedAt: datetime("completedAt"),
  },
  table => ({
    ownerIdx: index("transaction_owner_idx").on(table.userId, table.createdAt),
    idempotencyIdx: uniqueIndex("transaction_idempotency_idx").on(table.userId, table.idempotencyKey),
    statusIdx: index("transaction_status_idx").on(table.status),
  })
);

export const ledgerEntries = mysqlTable(
  "ledgerEntries",
  {
    id: int("id").autoincrement().primaryKey(),
    transactionId: int("transactionId").notNull(),
    walletId: int("walletId").notNull(),
    direction: mysqlEnum("direction", ["debit", "credit"]).notNull(),
    amountMinor: int("amountMinor").notNull(),
    balanceAfterMinor: int("balanceAfterMinor").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    transactionIdx: index("ledger_transaction_idx").on(table.transactionId),
    walletIdx: index("ledger_wallet_idx").on(table.walletId, table.createdAt),
  })
);

export const notifications = mysqlTable(
  "notifications",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    type: mysqlEnum("type", ["success", "received", "failed", "suspicious", "info"]).default("info").notNull(),
    title: varchar("title", { length: 160 }).notNull(),
    body: text("body").notNull(),
    transactionId: int("transactionId"),
    isRead: boolean("isRead").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    ownerIdx: index("notification_owner_idx").on(table.userId, table.createdAt),
  })
);

export const auditEvents = mysqlTable(
  "auditEvents",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId"),
    actorUserId: int("actorUserId"),
    action: varchar("action", { length: 120 }).notNull(),
    entityType: varchar("entityType", { length: 80 }).notNull(),
    entityId: varchar("entityId", { length: 80 }),
    metadata: text("metadata"),
    ipAddress: varchar("ipAddress", { length: 64 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    actorIdx: index("audit_actor_idx").on(table.actorUserId, table.createdAt),
    entityIdx: index("audit_entity_idx").on(table.entityType, table.entityId),
  })
);

export const securitySettings = mysqlTable(
  "securitySettings",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    twoFactorEnabled: boolean("twoFactorEnabled").default(false).notNull(),
    transactionLimitMinor: int("transactionLimitMinor").default(500000).notNull(),
    failedAuthAttempts: int("failedAuthAttempts").default(0).notNull(),
    lockedUntil: datetime("lockedUntil"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    ownerIdx: uniqueIndex("security_owner_idx").on(table.userId),
  })
);

export const activeSessions = mysqlTable(
  "activeSessions",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    deviceLabel: varchar("deviceLabel", { length: 120 }).notNull(),
    lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
    expiresAt: datetime("expiresAt").notNull(),
    revokedAt: datetime("revokedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    ownerIdx: index("session_owner_idx").on(table.userId, table.lastSeenAt),
  })
);

export const otpChallenges = mysqlTable(
  "otpChallenges",
  {
    id: int("id").autoincrement().primaryKey(),
    userId: int("userId").notNull(),
    purpose: mysqlEnum("purpose", ["two_factor", "password_recovery", "sensitive_action"]).notNull(),
    codeHash: varchar("codeHash", { length: 128 }).notNull(),
    attempts: int("attempts").default(0).notNull(),
    maxAttempts: int("maxAttempts").default(5).notNull(),
    expiresAt: datetime("expiresAt").notNull(),
    consumedAt: datetime("consumedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => ({
    ownerIdx: index("otp_owner_idx").on(table.userId, table.createdAt),
  })
);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Wallet = typeof wallets.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
