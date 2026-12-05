import { describe, expect, it } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import type { BusinessRole } from "./supabase";

type RoleContextOptions = { role: BusinessRole; active?: boolean };

function createRoleContext({ role, active = true }: RoleContextOptions): TrpcContext {
  const now = new Date();
  const profile = {
    id: `${role}-profile-00000000-0000-0000-0000-000000000000`,
    manus_open_id: `${role}-open-id`,
    full_name: `Test ${role}`,
    email: `${role}@example.com`,
    phone: null,
    role,
    is_active: active,
  };

  return {
    user: {
      id: 1,
      openId: profile.manus_open_id,
      email: profile.email,
      name: profile.full_name,
      loginMethod: "manus",
      role: "user",
      createdAt: now,
      updatedAt: now,
      lastSignedIn: now,
      profileId: profile.id,
      businessRole: role,
      profile,
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

async function expectTrpcCode(action: () => Promise<unknown>, code: TRPCError["code"]) {
  await expect(action()).rejects.toMatchObject({ code });
}

describe("autorização server-side do Mercado CTRL+PLAY", () => {
  it("bloqueia cliente de chamar operação e administração", async () => {
    const caller = appRouter.createCaller(createRoleContext({ role: "customer" }));
    await expectTrpcCode(() => caller.operations.queue(), "FORBIDDEN");
    await expectTrpcCode(() => caller.admin.overview(), "FORBIDDEN");
  });

  it("bloqueia funcionário de chamar administração e procedures do cliente", async () => {
    const caller = appRouter.createCaller(createRoleContext({ role: "employee" }));
    await expectTrpcCode(() => caller.admin.overview(), "FORBIDDEN");
    await expectTrpcCode(() => caller.customer.orders(), "FORBIDDEN");
  });

  it("bloqueia administrador de usar procedures exclusivas do cliente", async () => {
    const caller = appRouter.createCaller(createRoleContext({ role: "admin" }));
    await expectTrpcCode(() => caller.customer.orders(), "FORBIDDEN");
  });

  it("bloqueia qualquer procedure protegida para perfil inativo", async () => {
    const caller = appRouter.createCaller(createRoleContext({ role: "customer", active: false }));
    await expectTrpcCode(() => caller.customer.orders(), "FORBIDDEN");
    await expectTrpcCode(() => caller.operations.queue(), "FORBIDDEN");
    await expectTrpcCode(() => caller.admin.overview(), "FORBIDDEN");
  });
});
