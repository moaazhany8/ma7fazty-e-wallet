import { TRPCError } from "@trpc/server";
import { createHash, randomInt } from "node:crypto";
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  activeSessions,
  auditEvents,
  otpChallenges,
  bankAccounts,
  ledgerEntries,
  notifications,
  securitySettings,
  transactions,
  users,
  wallets,
} from "../drizzle/schema";
import {
  ensureUserResources,
  getDb,
  getWalletForUser,
  listNotifications,
  listUserBankAccounts,
  listWalletTransactions,
  requireDb,
  revokeOtherSessions,
  writeAuditEvent,
} from "./db";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";

const positiveMinor = z.number().int().positive().max(100_000_000);
const idempotencyKey = z.string().min(16).max(96).regex(/^[a-zA-Z0-9_-]+$/);

async function getOwnedWallet(userId: number) {
  const wallet = await getWalletForUser(userId);
  if (!wallet || wallet.status !== "active") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Wallet is not active" });
  }
  return wallet;
}

const hashOtp = (code: string) => createHash("sha256").update(code).digest("hex");
const allowedTransitions: Record<string, string[]> = {
  pending: ["review", "success", "failed", "cancelled"],
  review: ["success", "failed", "cancelled"],
};
async function addNotification(input: { userId: number; type: "success" | "received" | "failed" | "suspicious" | "info"; title: string; body: string; transactionId?: number }) {
  const db = await requireDb();
  await db.insert(notifications).values(input);
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  wallet: router({
    summary: protectedProcedure.query(async ({ ctx }) => {
      await ensureUserResources(ctx.user);
      const wallet = await getOwnedWallet(ctx.user.id);
      const recent = await listWalletTransactions(ctx.user.id, 5);
      const banks = await listUserBankAccounts(ctx.user.id);
      return { wallet, recent, linkedBanks: banks };
    }),
    transactions: protectedProcedure
      .input(z.object({ limit: z.number().int().min(1).max(100).default(25), search: z.string().trim().max(80).optional() }))
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const base = eq(transactions.userId, ctx.user.id);
        const predicate = input.search ? and(base, or(like(transactions.description, `%${input.search}%`), like(transactions.counterpartyName, `%${input.search}%`))) : base;
        return db.select().from(transactions).where(predicate).orderBy(desc(transactions.createdAt)).limit(input.limit);
      }),
    transactionDetails: protectedProcedure.input(z.object({ transactionId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await requireDb();
      const row = await db.select().from(transactions).where(and(eq(transactions.id, input.transactionId), eq(transactions.userId, ctx.user.id))).limit(1);
      if (!row[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Transaction not found" });
      return row[0];
    }),
  }),

  bankAccounts: router({
    list: protectedProcedure.query(({ ctx }) => listUserBankAccounts(ctx.user.id)),
    add: protectedProcedure.input(z.object({ bankName: z.string().trim().min(2).max(120), accountNumber: z.string().regex(/^\d{8,34}$/) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const accountRef = `acct_${ctx.user.id}_${input.accountNumber.slice(-4)}_${Date.now()}`;
      await db.insert(bankAccounts).values({ userId: ctx.user.id, bankName: input.bankName, accountLast4: input.accountNumber.slice(-4), accountRef, status: "pending" });
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "bank_account.added", entityType: "bankAccount", entityId: accountRef });
      return { status: "pending" as const, accountLast4: input.accountNumber.slice(-4) };
    }),
    verify: protectedProcedure.input(z.object({ accountId: z.number().int().positive(), verificationCode: z.string().regex(/^\d{6}$/) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const account = await db.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.accountId), eq(bankAccounts.userId, ctx.user.id))).limit(1);
      if (!account[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Bank account not found" });
      const success = input.verificationCode === "123456";
      await db.update(bankAccounts).set({ status: success ? "verified" : "failed", failureCode: success ? null : "INVALID_VERIFICATION_CODE", verifiedAt: success ? new Date() : null }).where(eq(bankAccounts.id, input.accountId));
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: success ? "bank_account.verified" : "bank_account.verification_failed", entityType: "bankAccount", entityId: String(input.accountId) });
      if (!success) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid verification code" });
      return { success: true as const };
    }),
  }),

  transfers: router({
    create: protectedProcedure.input(z.object({ recipientUserId: z.number().int().positive(), amountMinor: positiveMinor, idempotencyKey, note: z.string().trim().max(255).optional() })).mutation(async ({ ctx, input }) => {
      if (input.recipientUserId === ctx.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot transfer to yourself" });
      const db = await requireDb();
      const source = await getOwnedWallet(ctx.user.id);
      const recipient = await db.select().from(users).where(eq(users.id, input.recipientUserId)).limit(1);
      if (!recipient[0] || recipient[0].accountStatus !== "active") throw new TRPCError({ code: "BAD_REQUEST", message: "Recipient is not available" });
      await ensureUserResources(recipient[0]);
      const recipientWallet = await getWalletForUser(recipient[0].id);
      if (!recipientWallet || recipientWallet.status !== "active") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Recipient wallet is not active" });
      const duplicate = await db.select().from(transactions).where(and(eq(transactions.userId, ctx.user.id), eq(transactions.idempotencyKey, input.idempotencyKey))).limit(1);
      if (duplicate[0]) return duplicate[0];
      const security = await db.select().from(securitySettings).where(eq(securitySettings.userId, ctx.user.id)).limit(1);
      if (security[0] && input.amountMinor > security[0].transactionLimitMinor) throw new TRPCError({ code: "BAD_REQUEST", message: "Transaction limit exceeded" });
      const created = await db.transaction(async tx => {
        const [row] = await tx.insert(transactions).values({ userId: ctx.user.id, type: "transfer", status: "success", amountMinor: input.amountMinor, counterpartyName: recipient[0].name ?? recipient[0].email ?? `User ${recipient[0].id}`, counterpartyUserId: recipient[0].id, idempotencyKey: input.idempotencyKey, description: input.note ?? "Wallet transfer", completedAt: new Date() }).$returningId();
        const debitResult = await tx.update(wallets).set({ balanceMinor: sql`${wallets.balanceMinor} - ${input.amountMinor}` }).where(and(eq(wallets.id, source.id), sql`${wallets.balanceMinor} >= ${input.amountMinor}`));
        if (debitResult[0].affectedRows !== 1) throw new TRPCError({ code: "BAD_REQUEST", message: "Insufficient balance" });
        const creditResult = await tx.update(wallets).set({ balanceMinor: sql`${wallets.balanceMinor} + ${input.amountMinor}` }).where(eq(wallets.id, recipientWallet.id));
        if (creditResult[0].affectedRows !== 1) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Recipient wallet is not available" });
        const [sourceAfter] = await tx.select({ balanceMinor: wallets.balanceMinor }).from(wallets).where(eq(wallets.id, source.id)).limit(1);
        const [recipientAfter] = await tx.select({ balanceMinor: wallets.balanceMinor }).from(wallets).where(eq(wallets.id, recipientWallet.id)).limit(1);
        if (!sourceAfter || !recipientAfter) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Wallet state could not be read" });
        await tx.insert(notifications).values([
          { userId: ctx.user.id, type: "success", title: "Transfer successful", body: `You sent ${(input.amountMinor / 100).toFixed(2)} EGP.`, transactionId: row.id },
          { userId: recipient[0].id, type: "received", title: "Money received", body: `You received ${(input.amountMinor / 100).toFixed(2)} EGP.`, transactionId: row.id },
        ]);
        await tx.insert(ledgerEntries).values([
          { transactionId: row.id, walletId: source.id, direction: "debit", amountMinor: input.amountMinor, balanceAfterMinor: sourceAfter.balanceMinor },
          { transactionId: row.id, walletId: recipientWallet.id, direction: "credit", amountMinor: input.amountMinor, balanceAfterMinor: recipientAfter.balanceMinor },
        ]);
        return { ...row, status: "success" as const, amountMinor: input.amountMinor };
      });
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "transfer.created", entityType: "transaction", entityId: String(created.id), metadata: { amountMinor: input.amountMinor } });
      return created;
    }),
  }),

  walletActions: router({
    topUp: protectedProcedure.input(z.object({ amountMinor: positiveMinor, idempotencyKey, providerRef: z.string().trim().max(128).optional() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const duplicate = await db.select().from(transactions).where(and(eq(transactions.userId, ctx.user.id), eq(transactions.idempotencyKey, input.idempotencyKey))).limit(1);
      if (duplicate[0]) return duplicate[0];
      const [row] = await db.insert(transactions).values({ userId: ctx.user.id, type: "topup", status: "pending", amountMinor: input.amountMinor, providerRef: input.providerRef, idempotencyKey: input.idempotencyKey, description: "Wallet top-up awaiting provider settlement" }).$returningId();
      await addNotification({ userId: ctx.user.id, type: "info", title: "Top-up pending", body: "Your top-up is awaiting verified provider settlement. Your balance was not changed.", transactionId: row.id });
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "wallet.topup_pending", entityType: "transaction", entityId: String(row.id) });
      return { ...row, status: "pending" as const };
    }),
    withdraw: protectedProcedure.input(z.object({ amountMinor: positiveMinor, bankAccountId: z.number().int().positive(), idempotencyKey })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const wallet = await getOwnedWallet(ctx.user.id);
      const duplicate = await db.select().from(transactions).where(and(eq(transactions.userId, ctx.user.id), eq(transactions.idempotencyKey, input.idempotencyKey))).limit(1);
      if (duplicate[0]) return duplicate[0];
      const bank = await db.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.userId, ctx.user.id), eq(bankAccounts.status, "verified"))).limit(1);
      if (!bank[0]) throw new TRPCError({ code: "BAD_REQUEST", message: "Verified bank account is required" });
      const result = await db.transaction(async tx => {
        const reserved = await tx.update(wallets).set({ reservedMinor: sql`${wallets.reservedMinor} + ${input.amountMinor}` }).where(and(eq(wallets.id, wallet.id), sql`${wallets.balanceMinor} - ${wallets.reservedMinor} >= ${input.amountMinor}`));
        if (reserved[0].affectedRows !== 1) throw new TRPCError({ code: "BAD_REQUEST", message: "Insufficient available balance" });
        const [row] = await tx.insert(transactions).values({ userId: ctx.user.id, type: "withdrawal", status: "review", amountMinor: input.amountMinor, bankAccountId: input.bankAccountId, idempotencyKey: input.idempotencyKey, description: "Wallet withdrawal" }).$returningId();
        return row;
      });
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "withdrawal.reviewed", entityType: "transaction", entityId: String(result.id) });
      return { ...result, status: "review" as const, amountMinor: input.amountMinor };
    }),
    payBill: protectedProcedure.input(z.object({ provider: z.string().trim().min(2).max(80), accountReference: z.string().trim().min(3).max(80), amountMinor: positiveMinor, idempotencyKey })).mutation(async ({ ctx, input }) => {
      const wallet = await getOwnedWallet(ctx.user.id);
      const db = await requireDb();
      const duplicate = await db.select().from(transactions).where(and(eq(transactions.userId, ctx.user.id), eq(transactions.idempotencyKey, input.idempotencyKey))).limit(1);
      if (duplicate[0]) return duplicate[0];
      const result = await db.transaction(async tx => {
        const reserved = await tx.update(wallets).set({ reservedMinor: sql`${wallets.reservedMinor} + ${input.amountMinor}` }).where(and(eq(wallets.id, wallet.id), sql`${wallets.balanceMinor} - ${wallets.reservedMinor} >= ${input.amountMinor}`));
        if (reserved[0].affectedRows !== 1) throw new TRPCError({ code: "BAD_REQUEST", message: "Insufficient available balance" });
        const [row] = await tx.insert(transactions).values({ userId: ctx.user.id, type: "payment", status: "review", amountMinor: input.amountMinor, idempotencyKey: input.idempotencyKey, description: `${input.provider} bill`, metadata: JSON.stringify({ accountReference: input.accountReference }) }).$returningId();
        return row;
      });
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "bill_payment.reviewed", entityType: "transaction", entityId: String(result.id) });
      return { ...result, status: "review" as const, amountMinor: input.amountMinor };
    }),
  }),

  financial: router({
    transition: adminProcedure.input(z.object({ transactionId: z.number().int().positive(), status: z.enum(["success", "failed", "cancelled"]), providerRef: z.string().trim().min(3).max(128).optional(), failureCode: z.string().trim().max(64).optional(), providerVerified: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const result = await db.transaction(async tx => {
        const rows = await tx.select().from(transactions).where(eq(transactions.id, input.transactionId)).limit(1);
        const transaction = rows[0];
        if (!transaction) throw new TRPCError({ code: "NOT_FOUND", message: "Transaction not found" });
        if (!allowedTransitions[transaction.status]?.includes(input.status)) throw new TRPCError({ code: "CONFLICT", message: `Cannot transition ${transaction.status} to ${input.status}` });
        if (transaction.type === "topup" && input.status === "success" && (!input.providerVerified || !input.providerRef)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Verified provider settlement is required" });
        const wallet = await tx.select().from(wallets).where(and(eq(wallets.userId, transaction.userId), eq(wallets.currency, transaction.currency))).limit(1);
        if (!wallet[0]) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Wallet not found" });
        const isReserved = transaction.type === "withdrawal" || transaction.type === "payment";
        if (isReserved && input.status === "success") {
          const updated = await tx.update(wallets).set({ balanceMinor: sql`${wallets.balanceMinor} - ${transaction.amountMinor}`, reservedMinor: sql`${wallets.reservedMinor} - ${transaction.amountMinor}` }).where(and(eq(wallets.id, wallet[0].id), sql`${wallets.reservedMinor} >= ${transaction.amountMinor}`, sql`${wallets.balanceMinor} >= ${transaction.amountMinor}`));
          if (updated[0].affectedRows !== 1) throw new TRPCError({ code: "CONFLICT", message: "Reserved balance is no longer available" });
          const [after] = await tx.select({ balanceMinor: wallets.balanceMinor }).from(wallets).where(eq(wallets.id, wallet[0].id));
          await tx.insert(ledgerEntries).values({ transactionId: transaction.id, walletId: wallet[0].id, direction: "debit", amountMinor: transaction.amountMinor, balanceAfterMinor: after.balanceMinor });
        } else if (isReserved && (input.status === "failed" || input.status === "cancelled")) {
          await tx.update(wallets).set({ reservedMinor: sql`${wallets.reservedMinor} - ${transaction.amountMinor}` }).where(and(eq(wallets.id, wallet[0].id), sql`${wallets.reservedMinor} >= ${transaction.amountMinor}`));
        } else if (transaction.type === "topup" && input.status === "success") {
          await tx.update(wallets).set({ balanceMinor: sql`${wallets.balanceMinor} + ${transaction.amountMinor}` }).where(eq(wallets.id, wallet[0].id));
          const [after] = await tx.select({ balanceMinor: wallets.balanceMinor }).from(wallets).where(eq(wallets.id, wallet[0].id));
          await tx.insert(ledgerEntries).values({ transactionId: transaction.id, walletId: wallet[0].id, direction: "credit", amountMinor: transaction.amountMinor, balanceAfterMinor: after.balanceMinor });
        }
	        await tx.update(transactions).set({ status: input.status, providerRef: input.providerRef ?? transaction.providerRef, failureCode: input.failureCode ?? null, completedAt: input.status === "success" ? new Date() : null }).where(eq(transactions.id, transaction.id));
        await tx.insert(notifications).values({ userId: transaction.userId, type: input.status === "success" ? "success" : "failed", title: `${transaction.type} ${input.status}`, body: input.status === "success" ? "Your transaction completed successfully." : `Your transaction is ${input.status}.`, transactionId: transaction.id });
	        return { ...transaction, status: input.status, providerRef: input.providerRef ?? transaction.providerRef, failureCode: input.failureCode ?? null };
      });
      await writeAuditEvent({ userId: result.userId, actorUserId: ctx.user.id, action: `transaction.${input.status}`, entityType: "transaction", entityId: String(result.id), metadata: { providerRef: input.providerRef, providerVerified: input.providerVerified } });
      return result;
    }),
    cancel: protectedProcedure.input(z.object({ transactionId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const row = await db.select().from(transactions).where(and(eq(transactions.id, input.transactionId), eq(transactions.userId, ctx.user.id))).limit(1);
      if (!row[0]) throw new TRPCError({ code: "NOT_FOUND", message: "Transaction not found" });
      if (!["pending", "review"].includes(row[0].status)) throw new TRPCError({ code: "CONFLICT", message: "Only pending transactions can be cancelled" });
      return db.update(transactions).set({ status: "cancelled", completedAt: new Date() }).where(eq(transactions.id, input.transactionId));
    }),
  }),
  identity: router({
    submit: protectedProcedure.input(z.object({ legalName: z.string().trim().min(2).max(120), documentType: z.enum(["national_id", "passport"]), documentLast4: z.string().regex(/^\d{4}$/) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await db.update(users).set({ identityStatus: "pending", name: input.legalName }).where(eq(users.id, ctx.user.id));
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "identity.submitted", entityType: "user", entityId: String(ctx.user.id), metadata: { documentType: input.documentType, documentLast4: input.documentLast4 } });
      return { status: "pending" as const };
    }),
  }),
  otp: router({
    begin: protectedProcedure.input(z.object({ purpose: z.enum(["two_factor", "password_recovery", "sensitive_action"]) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const [row] = await db.insert(otpChallenges).values({ userId: ctx.user.id, purpose: input.purpose, codeHash: hashOtp(code), expiresAt: new Date(Date.now() + 5 * 60_000) }).$returningId();
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "otp.issued", entityType: "otpChallenge", entityId: String(row.id), metadata: { purpose: input.purpose } });
      return { challengeId: row.id, expiresInSeconds: 300, ...(process.env.NODE_ENV === "development" ? { developmentCode: code } : {}) };
    }),
    verify: protectedProcedure.input(z.object({ challengeId: z.number().int().positive(), code: z.string().regex(/^\d{6}$/) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      const rows = await db.select().from(otpChallenges).where(and(eq(otpChallenges.id, input.challengeId), eq(otpChallenges.userId, ctx.user.id))).limit(1);
      const challenge = rows[0];
      if (!challenge || challenge.consumedAt || challenge.expiresAt < new Date()) throw new TRPCError({ code: "BAD_REQUEST", message: "OTP expired or unavailable" });
      if (challenge.attempts >= challenge.maxAttempts) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many OTP attempts" });
      if (hashOtp(input.code) !== challenge.codeHash) { await db.update(otpChallenges).set({ attempts: challenge.attempts + 1 }).where(eq(otpChallenges.id, challenge.id)); throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid OTP" }); }
      await db.update(otpChallenges).set({ consumedAt: new Date() }).where(eq(otpChallenges.id, challenge.id));
      return { verified: true as const };
    }),
  }),
  notifications: router({
    list: protectedProcedure.query(({ ctx }) => listNotifications(ctx.user.id)),
    markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
      const db = await requireDb();
      await db.update(notifications).set({ isRead: true }).where(eq(notifications.userId, ctx.user.id));
      return { success: true as const };
    }),
  }),

  security: router({
    getSettings: protectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      await ensureUserResources(ctx.user);
      const settings = await db.select().from(securitySettings).where(eq(securitySettings.userId, ctx.user.id)).limit(1);
      const sessions = await db.select().from(activeSessions).where(and(eq(activeSessions.userId, ctx.user.id), sql`${activeSessions.revokedAt} is null`)).orderBy(desc(activeSessions.lastSeenAt));
      return { settings: settings[0], sessions };
    }),
    updateSettings: protectedProcedure.input(z.object({ twoFactorEnabled: z.boolean().optional(), transactionLimitMinor: positiveMinor.optional() })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await ensureUserResources(ctx.user);
      await db.update(securitySettings).set(input).where(eq(securitySettings.userId, ctx.user.id));
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "security.settings_updated", entityType: "securitySettings", entityId: String(ctx.user.id), metadata: input });
      return { success: true as const };
    }),
    revokeOtherSessions: protectedProcedure.mutation(async ({ ctx }) => {
      await revokeOtherSessions(ctx.user.id);
      await writeAuditEvent({ userId: ctx.user.id, actorUserId: ctx.user.id, action: "security.other_sessions_revoked", entityType: "session" });
      return { success: true as const };
    }),
  }),

  admin: router({
    overview: adminProcedure.query(async () => {
      const db = await requireDb();
      const [usersCount] = await db.select({ count: sql<number>`count(*)` }).from(users);
      const [transactionsCount] = await db.select({ count: sql<number>`count(*)` }).from(transactions);
      const [suspiciousCount] = await db.select({ count: sql<number>`count(*)` }).from(notifications).where(eq(notifications.type, "suspicious"));
      return { users: Number(usersCount.count), transactions: Number(transactionsCount.count), suspicious: Number(suspiciousCount.count) };
    }),
    users: adminProcedure.input(z.object({ search: z.string().trim().max(80).optional() })).query(async ({ input }) => {
      const db = await requireDb();
      const predicate = input.search ? or(like(users.name, `%${input.search}%`), like(users.email, `%${input.search}%`), like(users.openId, `%${input.search}%`)) : undefined;
      return db.select({ id: users.id, name: users.name, email: users.email, role: users.role, identityStatus: users.identityStatus, accountStatus: users.accountStatus, createdAt: users.createdAt }).from(users).where(predicate).orderBy(desc(users.createdAt)).limit(100);
    }),
    updateRole: adminProcedure.input(z.object({ userId: z.number().int().positive(), role: z.enum(["user", "admin"]) })).mutation(async ({ ctx, input }) => {
      const db = await requireDb();
      await db.update(users).set({ role: input.role }).where(eq(users.id, input.userId));
      await writeAuditEvent({ userId: input.userId, actorUserId: ctx.user.id, action: "admin.role_updated", entityType: "user", entityId: String(input.userId), metadata: { role: input.role } });
      return { success: true as const };
    }),
    auditLog: adminProcedure.query(async () => {
      const db = await requireDb();
      return db.select().from(auditEvents).orderBy(desc(auditEvents.createdAt)).limit(100);
    }),
    suspiciousActivity: adminProcedure.query(async () => {
      const db = await requireDb();
      return db.select().from(notifications).where(eq(notifications.type, "suspicious")).orderBy(desc(notifications.createdAt)).limit(100);
    }),
  }),
});

export type AppRouter = typeof appRouter;
