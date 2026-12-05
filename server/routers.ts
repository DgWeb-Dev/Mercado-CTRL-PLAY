import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { adminProcedure, customerProcedure, employeeProcedure, publicProcedure, router } from "./_core/trpc";
import {
  adjustInventory,
  createCategory,
  createOrder,
  createProduct,
  confirmPickupPayment,
  expireReservations,
  getAdminOverview,
  listCustomerNotifications,
  listCategories,
  listAdminOrders,
  listAdminProducts,
  listAuditLogs,
  listCustomerOrders,
  listInventoryAdjustments,
  listMarketSettings,
  listOrderReturns,
  listPickupQueue,
  listProducts,
  listProfiles,
  markNotificationRead,
  rotatePickupToken,
  setMarketSetting,
  simulatePayment,
  transitionOrder,
  updateOrderItemFulfillment,
  updateCategory,
  updateProduct,
  updateProfile,
  validatePickup,
} from "./supabase";
import { systemRouter } from "./_core/systemRouter";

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

  catalog: router({
    products: publicProcedure.query(() => listProducts(false)),
    categories: publicProcedure.query(() => listCategories()),
  }),

  customer: router({
    orders: customerProcedure.query(({ ctx }) => {
      if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil de cliente não está pronto" });
      return listCustomerOrders(ctx.user.profileId);
    }),
    createOrder: customerProcedure
      .input(z.object({
        items: z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(99) })).min(1).max(30),
        paymentMethod: z.enum(["pay_at_pickup", "pay_in_app"]),
        customerNotes: z.string().max(500).optional(),
        clientRequestId: z.string().uuid().optional(),
      }))
      .mutation(({ ctx, input }) => {
        if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil de cliente não está pronto" });
        return createOrder(ctx.user.profileId, input);
      }),
    simulatePayment: customerProcedure
      .input(z.object({ orderId: z.string().uuid() }))
      .mutation(({ ctx, input }) => {
        if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil de cliente não está pronto" });
        return simulatePayment(ctx.user.profileId, input.orderId);
      }),
    rotatePickupToken: customerProcedure
      .input(z.object({ orderId: z.string().uuid() }))
      .mutation(({ ctx, input }) => {
        if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil de cliente não está pronto" });
        return rotatePickupToken(ctx.user.profileId, input.orderId);
      }),
    notifications: customerProcedure.query(({ ctx }) => {
      if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil de cliente não está pronto" });
      return listCustomerNotifications(ctx.user.profileId);
    }),
    markNotificationRead: customerProcedure
      .input(z.object({ notificationId: z.string().uuid() }))
      .mutation(({ ctx, input }) => {
        if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil de cliente não está pronto" });
        return markNotificationRead(ctx.user.profileId, input.notificationId);
      }),
  }),

  operations: router({
    queue: employeeProcedure.query(() => listPickupQueue()),
    validatePickup: employeeProcedure
      .input(z.object({ token: z.string().min(12).max(160) }))
      .mutation(async ({ ctx, input }) => {
        if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil operacional não está pronto" });
        return validatePickup(ctx.user.profileId, input.token);
      }),
    confirmPickupPayment: employeeProcedure
      .input(z.object({ orderId: z.string().uuid() }))
      .mutation(({ ctx, input }) => {
        if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil operacional não está pronto" });
        return confirmPickupPayment(ctx.user.profileId, input.orderId);
      }),
    updateOrderItemFulfillment: employeeProcedure
      .input(z.object({ orderItemId: z.string().uuid(), status: z.enum(["pending", "separated", "unavailable", "cancelled"]), fulfilledQuantity: z.number().int().min(0).max(99) }))
      .mutation(({ ctx, input }) => {
        if (!ctx.user?.profileId) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Perfil operacional não está pronto" });
        return updateOrderItemFulfillment(ctx.user.profileId, input);
      }),
  }),

  admin: router({
    overview: adminProcedure.query(() => getAdminOverview()),
    products: adminProcedure.query(() => listAdminProducts()),
    categories: adminProcedure.query(() => listCategories(true)),
    orders: adminProcedure
      .input(z.object({ status: z.string().optional(), search: z.string().max(80).optional() }).optional())
      .query(({ input }) => listAdminOrders(input ?? {})),
    profiles: adminProcedure.query(() => listProfiles()),
    auditLogs: adminProcedure.query(() => listAuditLogs()),
    inventoryAdjustments: adminProcedure
      .input(z.object({ productId: z.string().uuid().optional() }).optional())
      .query(({ input }) => listInventoryAdjustments(input?.productId)),
    settings: adminProcedure.query(() => listMarketSettings()),
    returns: adminProcedure.query(() => listOrderReturns()),
    createCategory: adminProcedure
      .input(z.object({ name: z.string().trim().min(1).max(120), slug: z.string().trim().min(1).max(120), description: z.string().max(500).optional(), sortOrder: z.number().int().min(0).max(10000).optional() }))
      .mutation(({ ctx, input }) => createCategory(ctx.user.profileId, input)),
    updateCategory: adminProcedure
      .input(z.object({ categoryId: z.string().uuid(), name: z.string().trim().min(1).max(120).optional(), slug: z.string().trim().min(1).max(120).optional(), description: z.string().max(500).nullable().optional(), sortOrder: z.number().int().min(0).max(10000).optional(), isActive: z.boolean().optional() }))
      .mutation(({ ctx, input }) => updateCategory(ctx.user.profileId, input.categoryId, input)),
    createProduct: adminProcedure
      .input(z.object({ categoryId: z.string().uuid().nullable().optional(), name: z.string().trim().min(1).max(160), slug: z.string().trim().min(1).max(160), description: z.string().max(1000).optional(), sku: z.string().max(80).optional(), imageUrl: z.string().url().max(500).optional(), priceCents: z.number().int().min(0), compareAtPriceCents: z.number().int().min(0).nullable().optional(), unit: z.string().trim().min(1).max(20), minimumQuantity: z.number().int().min(0).max(1000000).optional() }))
      .mutation(({ ctx, input }) => createProduct(ctx.user.profileId, input)),
    updateProduct: adminProcedure
      .input(z.object({ productId: z.string().uuid(), categoryId: z.string().uuid().nullable().optional(), name: z.string().trim().min(1).max(160).optional(), slug: z.string().trim().min(1).max(160).optional(), description: z.string().max(1000).nullable().optional(), sku: z.string().max(80).nullable().optional(), imageUrl: z.string().url().max(500).nullable().optional(), priceCents: z.number().int().min(0).optional(), compareAtPriceCents: z.number().int().min(0).nullable().optional(), unit: z.string().trim().min(1).max(20).optional(), isActive: z.boolean().optional() }))
      .mutation(({ ctx, input }) => updateProduct(ctx.user.profileId, input.productId, input)),
    adjustInventory: adminProcedure
      .input(z.object({ productId: z.string().uuid(), quantityDelta: z.number().int().min(-1000000).max(1000000).refine(value => value !== 0, "O ajuste não pode ser zero"), reason: z.string().trim().min(3).max(300) }))
      .mutation(({ ctx, input }) => adjustInventory(ctx.user.profileId, input)),
    expireReservations: adminProcedure.mutation(() => expireReservations()),
    setSetting: adminProcedure
      .input(z.object({ key: z.string().trim().min(1).max(120), value: z.record(z.string(), z.unknown()), description: z.string().max(500).optional() }))
      .mutation(({ ctx, input }) => setMarketSetting(ctx.user.profileId, input)),
    transitionOrder: adminProcedure
      .input(z.object({ orderId: z.string().uuid(), status: z.enum(["preparing", "ready_for_pickup", "cancelled"]), reason: z.string().max(300).optional() }))
      .mutation(({ ctx, input }) => transitionOrder(ctx.user.profileId, input)),
    updateProfile: adminProcedure
      .input(z.object({ profileId: z.string().uuid(), role: z.enum(["customer", "employee", "admin"]).optional(), isActive: z.boolean().optional() }))
      .mutation(({ ctx, input }) => updateProfile(ctx.user.profileId, input.profileId, input)),
  }),
});

export type AppRouter = typeof appRouter;
