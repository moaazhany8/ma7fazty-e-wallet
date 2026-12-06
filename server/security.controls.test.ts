import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

const context = (user: TrpcContext["user"]): TrpcContext => ({
  user,
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
});

describe("financial authorization and validation controls", () => {
  it("rejects an unauthenticated transfer before touching the database", async () => {
    const caller = appRouter.createCaller(context(null));
    await expect(caller.transfers.create({ recipientUserId: 2, amountMinor: 100, idempotencyKey: "valid_test_key_123" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rejects non-admin access to provider transitions", async () => {
    const caller = appRouter.createCaller(context({ id: 7, openId: "user", name: "User", email: null, loginMethod: "test", role: "user", identityStatus: "unverified", accountStatus: "active", failedLoginAttempts: 0, lockedUntil: null, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() }));
    await expect(caller.financial.transition({ transactionId: 1, status: "success", providerVerified: true, providerRef: "provider-1" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects invalid health input through Zod", async () => {
    const caller = appRouter.createCaller(context(null));
    await expect(caller.system.health({ timestamp: -1 })).rejects.toBeInstanceOf(TRPCError);
  });
});
