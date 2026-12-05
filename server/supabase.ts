import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import type { User } from "../drizzle/schema";
import { ENV } from "./_core/env";

export type BusinessRole = "customer" | "employee" | "admin";

export type BusinessProfile = {
  id: string;
  manus_open_id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  role: BusinessRole;
  is_active: boolean;
};

export type ProductRow = {
  id: string;
  category_id: string | null;
  name: string;
  slug: string;
  description: string | null;
  sku: string | null;
  image_url: string | null;
  price_cents: number;
  compare_at_price_cents: number | null;
  unit: string;
  is_active: boolean;
};

export type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order?: number;
  is_active?: boolean;
};

type OrderRow = {
  id: string;
  order_number: string;
  customer_id: string;
  status: string;
  payment_method: string;
  payment_status: string;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  placed_at: string;
  updated_at: string;
};

type PickupTokenRow = {
  id: string;
  order_id: string;
  token_hash: string;
  token_preview: string;
  token_ciphertext: string | null;
  expires_at: string;
  used_at: string | null;
  revoked_at?: string | null;
};

export type PaymentRow = {
  order_id: string;
  provider: string | null;
  provider_payment_id: string | null;
  amount_cents: number;
  status: string;
  paid_at: string | null;
  confirmed_by?: string | null;
  confirmed_at?: string | null;
};

export type NotificationRow = {
  id: string;
  profile_id: string;
  order_id: string | null;
  event_type: string;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
};

export type MarketSettingRow = {
  key: string;
  value: Record<string, unknown>;
  description: string | null;
  updated_by: string | null;
  updated_at: string;
};

function getSecret(): string {
  const secret = ENV.pickupTokenSecret || ENV.cookieSecret || ENV.supabaseServiceRoleKey;
  if (!secret) throw new Error("A token secret is not configured");
  return secret;
}

function requireSupabase(): { url: string; key: string } {
  if (!ENV.supabaseUrl || !ENV.supabaseServiceRoleKey) {
    throw new Error("Supabase is not configured");
  }
  return { url: ENV.supabaseUrl.replace(/\/$/, ""), key: ENV.supabaseServiceRoleKey };
}

async function request<T>(
  table: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    query?: Record<string, string>;
    body?: unknown;
    prefer?: string;
  } = {},
): Promise<T> {
  const { url, key } = requireSupabase();
  const endpoint = new URL(`${url}/rest/v1/${table}`);
  for (const [name, value] of Object.entries(options.query ?? {})) endpoint.searchParams.set(name, value);

  const response = await fetch(endpoint, {
    method: options.method ?? "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      Prefer: options.prefer ?? "return=representation",
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  const raw = await response.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }
  if (!response.ok) {
    const message = typeof data === "object" && data && "message" in data ? String((data as { message: unknown }).message) : `Supabase request failed (${response.status})`;
    throw new Error(message);
  }
  return data as T;
}

async function rpc<T>(functionName: string, body: Record<string, unknown>): Promise<T> {
  return request<T>(`rpc/${functionName}`, { method: "POST", body, prefer: "return=representation" });
}

async function recordAudit(input: {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  outcome: "success" | "failure";
  metadata?: Record<string, unknown>;
}) {
  await request("audit_logs", {
    method: "POST",
    prefer: "return=minimal",
    body: {
      actor_id: input.actorId ?? null,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      outcome: input.outcome,
      metadata: input.metadata ?? {},
    },
  }).catch(() => undefined);
}

function hashToken(token: string): string {
  return createHmac("sha256", getSecret()).update(token.trim()).digest("hex");
}

function encryptToken(token: string): string {
  const key = createHash("sha256").update(getSecret()).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function decryptToken(ciphertext: string): string {
  const key = createHash("sha256").update(getSecret()).digest();
  const payload = Buffer.from(ciphertext, "base64url");
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}

function createPickupToken(): string {
  return `CTRL-${randomBytes(24).toString("base64url").toUpperCase()}`;
}

export async function ensureBusinessProfile(user: Pick<User, "openId" | "name" | "email">): Promise<BusinessProfile> {
  const found = await request<BusinessProfile[]>("profiles", {
    query: {
      manus_open_id: `eq.${user.openId}`,
      select: "id,manus_open_id,full_name,email,phone,role,is_active",
      limit: "1",
    },
  });
  if (found[0]) return found[0];

  if (user.email) {
    const byEmail = await request<BusinessProfile[]>("profiles", {
      query: {
        email: `eq.${user.email}`,
        select: "id,manus_open_id,full_name,email,phone,role,is_active",
        limit: "1",
      },
    });
    if (byEmail[0]) {
      const linked = await request<BusinessProfile[]>("profiles", {
        method: "PATCH",
        query: { id: `eq.${byEmail[0].id}` },
        body: { manus_open_id: user.openId, full_name: user.name ?? byEmail[0].full_name, email: user.email },
      });
      return linked[0] ?? { ...byEmail[0], manus_open_id: user.openId, full_name: user.name ?? byEmail[0].full_name, email: user.email };
    }
  }

  const created = await request<BusinessProfile[]>("profiles", {
    method: "POST",
    query: { on_conflict: "manus_open_id" },
    prefer: "resolution=merge-duplicates,return=representation",
    body: {
      manus_open_id: user.openId,
      full_name: user.name ?? null,
      email: user.email ?? null,
      role: "customer",
    },
  });
  if (!created[0]) throw new Error("Supabase did not return the new profile");
  return created[0];
}

export async function listProducts(includeInactive = false): Promise<ProductRow[]> {
  const query: Record<string, string> = {
    select: "id,category_id,name,slug,description,sku,image_url,price_cents,compare_at_price_cents,unit,is_active",
    order: "name.asc",
    limit: "100",
  };
  if (!includeInactive) query.is_active = "eq.true";
  return request<ProductRow[]>("products", { query });
}

export async function listCategories(includeInactive = false): Promise<CategoryRow[]> {
  const query: Record<string, string> = { select: "id,name,slug,description,sort_order,is_active", order: "sort_order.asc,name.asc", limit: "100" };
  if (!includeInactive) query.is_active = "eq.true";
  return request<CategoryRow[]>("categories", { query });
}

export async function listCustomerOrders(profileId: string) {
  const orders = await request<OrderRow[]>("orders", {
    query: {
      customer_id: `eq.${profileId}`,
      select: "id,order_number,customer_id,status,payment_method,payment_status,subtotal_cents,discount_cents,total_cents,reservation_expires_at,placed_at,updated_at",
      order: "placed_at.desc",
      limit: "50",
    },
  });
  if (orders.length === 0) return [];
  const ids = orders.map(order => order.id).join(",");
  const [items, tokens, payments] = await Promise.all([
    request<Array<{ order_id: string; product_name: string; quantity: number; unit: string; unit_price_cents: number; total_price_cents: number }>>("order_items", {
      query: { order_id: `in.(${ids})`, select: "order_id,product_name,quantity,unit,unit_price_cents,total_price_cents", order: "created_at.asc", limit: "500" },
    }),
    request<PickupTokenRow[]>("pickup_tokens", {
      query: { order_id: `in.(${ids})`, select: "id,order_id,token_hash,token_preview,token_ciphertext,expires_at,used_at,revoked_at", order: "created_at.desc", limit: "100" },
    }),
    request<PaymentRow[]>("payments", {
      query: { order_id: `in.(${ids})`, select: "order_id,provider,provider_payment_id,amount_cents,status,paid_at,confirmed_by,confirmed_at", limit: "100" },
    }),
  ]);
  return orders.map(order => {
    const token = tokens.find(item => item.order_id === order.id);
    const payment = payments.find(item => item.order_id === order.id);
    return {
      ...order,
      items: items.filter(item => item.order_id === order.id),
      payment,
      pickupToken: token?.token_ciphertext ? decryptToken(token.token_ciphertext) : null,
      pickupTokenPreview: token?.token_preview ?? null,
      pickupTokenExpiresAt: token?.expires_at ?? null,
      pickupTokenUsedAt: token?.used_at ?? null,
      pickupTokenRevokedAt: token?.revoked_at ?? null,
    };
  });
}

export async function createOrder(profileId: string, input: {
  items: Array<{ productId: string; quantity: number }>;
  paymentMethod: "pay_at_pickup" | "pay_in_app";
  customerNotes?: string;
  clientRequestId?: string;
}) {
  if (input.items.length === 0 || input.items.length > 30) throw new Error("O pedido precisa ter entre 1 e 30 itens diferentes");
  const normalized = input.items.map(item => ({ productId: item.productId, quantity: Math.floor(item.quantity) }));
  if (normalized.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99)) throw new Error("Quantidade de item inválida");
  const token = createPickupToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1000);
  const orderNumber = `CTRL-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;

  const rpcResult = await rpc<Array<{ order_id: string; order_number: string; created: boolean }>>("create_market_order", {
    p_customer_id: profileId,
    p_items: normalized,
    p_payment_method: input.paymentMethod,
    p_customer_notes: input.customerNotes ?? null,
    p_order_number: orderNumber,
    p_client_request_id: input.clientRequestId ?? randomBytes(16).toString("hex"),
    p_token_hash: hashToken(token),
    p_token_preview: `${token.slice(0, 9)}••••${token.slice(-4)}`,
    p_token_ciphertext: encryptToken(token),
    p_expires_at: expiresAt.toISOString(),
  });
  const result = rpcResult[0];
  if (!result) throw new Error("Não foi possível criar o pedido");

  const [orders, tokens] = await Promise.all([
    request<OrderRow[]>("orders", {
      query: { id: `eq.${result.order_id}`, select: "id,order_number,customer_id,status,payment_method,payment_status,subtotal_cents,discount_cents,total_cents,reservation_expires_at,placed_at,updated_at", limit: "1" },
    }),
    request<PickupTokenRow[]>("pickup_tokens", {
      query: { order_id: `eq.${result.order_id}`, select: "id,order_id,token_hash,token_preview,token_ciphertext,expires_at,used_at,revoked_at", limit: "1" },
    }),
  ]);
  const order = orders[0];
  const persistedToken = tokens[0];
  if (!order || !persistedToken) throw new Error("Pedido criado sem token de retirada persistido");

  return {
    order,
    token: persistedToken.token_ciphertext ? decryptToken(persistedToken.token_ciphertext) : token,
    expiresAt: persistedToken.expires_at,
    idempotentReplay: !result.created,
  };
}

export async function listPickupQueue() {
  const orders = await request<Array<OrderRow & { customer_id: string }>>("orders", {
    query: {
      status: "in.(confirmed,preparing,ready_for_pickup)",
      select: "id,order_number,customer_id,status,payment_method,payment_status,total_cents,reservation_expires_at,placed_at,updated_at",
      order: "updated_at.asc",
      limit: "100",
    },
  });
  if (orders.length === 0) return [];
  const profileIds = [...new Set(orders.map(order => order.customer_id))].join(",");
  const orderIds = orders.map(order => order.id).join(",");
  const [profiles, items] = await Promise.all([
    request<Array<Pick<BusinessProfile, "id" | "full_name" | "email" | "phone">>>("profiles", {
      query: { id: `in.(${profileIds})`, select: "id,full_name,email,phone", limit: "100" },
    }),
    request<Array<{ id: string; order_id: string; product_name: string; quantity: number; fulfilled_quantity: number; fulfillment_status: string }>>("order_items", {
      query: { order_id: `in.(${orderIds})`, select: "id,order_id,product_name,quantity,fulfilled_quantity,fulfillment_status", order: "created_at.asc", limit: "500" },
    }),
  ]);
  const profileById = new Map(profiles.map(profile => [profile.id, profile]));
  return orders.map(order => ({ ...order, customer: profileById.get(order.customer_id) ?? null, items: items.filter(item => item.order_id === order.id) }));
}

export async function validatePickup(profileId: string, rawToken: string) {
  const candidate = rawToken.trim().toUpperCase();
  if (candidate.length < 12) {
    await recordAudit({ actorId: profileId, action: "pickup.validation_failed", entityType: "pickup_token", outcome: "failure", metadata: { reason: "Token incompleto" } });
    return { ok: false as const, reason: "Token incompleto" };
  }

  const result = await rpc<Array<{ ok: boolean; reason: string; result_order_id: string | null; result_order_number: string | null }>>("consume_pickup_token", {
    p_actor_id: profileId,
    p_token_hash: hashToken(candidate),
    p_now: new Date().toISOString(),
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A validação não retornou um resultado");
  return outcome.ok
    ? { ok: true as const, orderNumber: outcome.result_order_number ?? "" }
    : { ok: false as const, reason: outcome.reason };
}

export async function getAdminOverview() {
  const [orders, products, profiles] = await Promise.all([
    request<Array<Pick<OrderRow, "status" | "payment_status" | "total_cents">>>("orders", { query: { select: "status,payment_status,total_cents", order: "placed_at.desc", limit: "500" } }),
    request<Array<Pick<ProductRow, "id" | "is_active">>>("products", { query: { select: "id,is_active", limit: "500" } }),
    request<Array<Pick<BusinessProfile, "id" | "role" | "is_active">>>("profiles", { query: { select: "id,role,is_active", limit: "500" } }),
  ]);
  return {
    ordersTotal: orders.length,
    readyForPickup: orders.filter(order => order.status === "ready_for_pickup").length,
    pendingPayment: orders.filter(order => order.payment_status === "pending").length,
    revenueCents: orders.filter(order => order.payment_status === "paid").reduce((sum, order) => sum + order.total_cents, 0),
    activeProducts: products.filter(product => product.is_active).length,
    activeProfiles: profiles.filter(profile => profile.is_active).length,
    employees: profiles.filter(profile => profile.role === "employee" || profile.role === "admin").length,
  };
}

export async function listAdminOrders(filters: { status?: string; search?: string } = {}) {
  const query: Record<string, string> = {
    select: "id,order_number,customer_id,status,payment_method,payment_status,subtotal_cents,discount_cents,total_cents,reservation_expires_at,placed_at,updated_at",
    order: "updated_at.desc",
    limit: "100",
  };
  if (filters.status && filters.status !== "all") query.status = `eq.${filters.status}`;
  if (filters.search?.trim()) query.order_number = `ilike.*${filters.search.trim().replace(/[,*()]/g, "")}*`;

  const orders = await request<OrderRow[]>("orders", { query });
  if (orders.length === 0) return [];
  const orderIds = orders.map(order => order.id).join(",");
  const customerIds = [...new Set(orders.map(order => order.customer_id))].join(",");
  const [profiles, items, payments] = await Promise.all([
    request<Array<Pick<BusinessProfile, "id" | "full_name" | "email" | "phone">>>("profiles", {
      query: { id: `in.(${customerIds})`, select: "id,full_name,email,phone", limit: "100" },
    }),
    request<Array<{ order_id: string; product_name: string; quantity: number; unit_price_cents: number; total_price_cents: number }>>("order_items", {
      query: { order_id: `in.(${orderIds})`, select: "order_id,product_name,quantity,unit_price_cents,total_price_cents", order: "created_at.asc", limit: "500" },
    }),
    request<PaymentRow[]>("payments", {
      query: { order_id: `in.(${orderIds})`, select: "order_id,provider,provider_payment_id,amount_cents,status,paid_at,confirmed_by,confirmed_at", limit: "100" },
    }),
  ]);
  const profileById = new Map(profiles.map(profile => [profile.id, profile]));
  const paymentByOrder = new Map(payments.map(payment => [payment.order_id, payment]));
  return orders.map(order => ({
    ...order,
    customer: profileById.get(order.customer_id) ?? null,
    items: items.filter(item => item.order_id === order.id),
    payment: paymentByOrder.get(order.id) ?? null,
  }));
}

export async function listAdminProducts() {
  const [products, inventory, categories] = await Promise.all([
    listProducts(true),
    request<Array<{ product_id: string; quantity: number; reserved_quantity: number; minimum_quantity: number }>>("inventory", {
      query: { select: "product_id,quantity,reserved_quantity,minimum_quantity", limit: "500" },
    }),
    listCategories(true),
  ]);
  const inventoryByProduct = new Map(inventory.map(item => [item.product_id, item]));
  const categoryById = new Map(categories.map(category => [category.id, category]));
  return products.map(product => ({ ...product, inventory: inventoryByProduct.get(product.id) ?? null, category: product.category_id ? categoryById.get(product.category_id) ?? null : null }));
}

export async function listInventoryAdjustments(productId?: string) {
  const query: Record<string, string> = { select: "id,product_id,quantity_delta,reason,actor_id,created_at", order: "created_at.desc", limit: "100" };
  if (productId) query.product_id = `eq.${productId}`;
  return request<Array<{ id: string; product_id: string; quantity_delta: number; reason: string; actor_id: string | null; created_at: string }>>("inventory_adjustments", { query });
}

export async function listProfiles() {
  return request<BusinessProfile[]>("profiles", {
    query: { select: "id,manus_open_id,full_name,email,phone,role,is_active", order: "created_at.desc", limit: "100" },
  });
}

export async function listAuditLogs() {
  return request<Array<{ id: string; actor_id: string | null; action: string; entity_type: string; entity_id: string | null; outcome: string; metadata: Record<string, unknown>; created_at: string }>>("audit_logs", {
    query: { select: "id,actor_id,action,entity_type,entity_id,outcome,metadata,created_at", order: "created_at.desc", limit: "100" },
  });
}

export async function createCategory(actorId: string, input: { name: string; slug: string; description?: string; sortOrder?: number }) {
  const created = await request<CategoryRow[]>("categories", {
    method: "POST",
    body: { name: input.name.trim(), slug: input.slug.trim().toLowerCase(), description: input.description?.trim() || null, sort_order: input.sortOrder ?? 0, is_active: true },
  });
  const category = created[0];
  if (!category) throw new Error("Não foi possível criar a categoria");
  await recordAudit({ actorId, action: "category.created", entityType: "category", entityId: category.id, outcome: "success", metadata: { name: category.name } });
  return category;
}

export async function updateCategory(actorId: string, categoryId: string, input: { name?: string; slug?: string; description?: string | null; sortOrder?: number; isActive?: boolean }) {
  const body: Record<string, unknown> = {};
  if (input.name !== undefined) body.name = input.name.trim();
  if (input.slug !== undefined) body.slug = input.slug.trim().toLowerCase();
  if (input.description !== undefined) body.description = input.description?.trim() || null;
  if (input.sortOrder !== undefined) body.sort_order = input.sortOrder;
  if (input.isActive !== undefined) body.is_active = input.isActive;
  const updated = await request<CategoryRow[]>("categories", { method: "PATCH", query: { id: `eq.${categoryId}` }, body });
  const category = updated[0];
  if (!category) throw new Error("Categoria não encontrada");
  await recordAudit({ actorId, action: "category.updated", entityType: "category", entityId: categoryId, outcome: "success", metadata: body });
  return category;
}

export async function createProduct(actorId: string, input: {
  categoryId?: string | null;
  name: string;
  slug: string;
  description?: string;
  sku?: string;
  imageUrl?: string;
  priceCents: number;
  compareAtPriceCents?: number | null;
  unit: string;
  minimumQuantity?: number;
}) {
  const created = await request<ProductRow[]>("products", {
    method: "POST",
    body: {
      category_id: input.categoryId ?? null,
      name: input.name.trim(),
      slug: input.slug.trim().toLowerCase(),
      description: input.description?.trim() || null,
      sku: input.sku?.trim() || null,
      image_url: input.imageUrl?.trim() || null,
      price_cents: input.priceCents,
      compare_at_price_cents: input.compareAtPriceCents ?? null,
      unit: input.unit.trim(),
      is_active: true,
    },
  });
  const product = created[0];
  if (!product) throw new Error("Não foi possível criar o produto");
  try {
    await request("inventory", {
      method: "POST",
      body: { product_id: product.id, quantity: 0, reserved_quantity: 0, minimum_quantity: input.minimumQuantity ?? 0 },
    });
  } catch (error) {
    await request("products", { method: "DELETE", query: { id: `eq.${product.id}` }, prefer: "return=minimal" }).catch(() => undefined);
    throw error;
  }
  await recordAudit({ actorId, action: "product.created", entityType: "product", entityId: product.id, outcome: "success", metadata: { name: product.name, price_cents: product.price_cents } });
  return product;
}

export async function updateProduct(actorId: string, productId: string, input: Partial<{
  categoryId: string | null;
  name: string;
  slug: string;
  description: string | null;
  sku: string | null;
  imageUrl: string | null;
  priceCents: number;
  compareAtPriceCents: number | null;
  unit: string;
  isActive: boolean;
}>) {
  const body: Record<string, unknown> = {};
  if (input.categoryId !== undefined) body.category_id = input.categoryId;
  if (input.name !== undefined) body.name = input.name.trim();
  if (input.slug !== undefined) body.slug = input.slug.trim().toLowerCase();
  if (input.description !== undefined) body.description = input.description?.trim() || null;
  if (input.sku !== undefined) body.sku = input.sku?.trim() || null;
  if (input.imageUrl !== undefined) body.image_url = input.imageUrl?.trim() || null;
  if (input.priceCents !== undefined) body.price_cents = input.priceCents;
  if (input.compareAtPriceCents !== undefined) body.compare_at_price_cents = input.compareAtPriceCents;
  if (input.unit !== undefined) body.unit = input.unit.trim();
  if (input.isActive !== undefined) body.is_active = input.isActive;
  const updated = await request<ProductRow[]>("products", { method: "PATCH", query: { id: `eq.${productId}` }, body });
  const product = updated[0];
  if (!product) throw new Error("Produto não encontrado");
  await recordAudit({ actorId, action: "product.updated", entityType: "product", entityId: productId, outcome: "success", metadata: body });
  return product;
}

export async function adjustInventory(actorId: string, input: { productId: string; quantityDelta: number; reason: string }) {
  const result = await rpc<Array<{ ok: boolean; reason: string; new_quantity: number | null; new_reserved_quantity: number | null }>>("adjust_market_inventory", {
    p_actor_id: actorId,
    p_product_id: input.productId,
    p_quantity_delta: input.quantityDelta,
    p_reason: input.reason,
  });
  const outcome = result[0];
  if (!outcome) throw new Error("O ajuste não retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { quantity: outcome.new_quantity, reservedQuantity: outcome.new_reserved_quantity };
}

export async function transitionOrder(actorId: string, input: { orderId: string; status: "preparing" | "ready_for_pickup" | "cancelled"; reason?: string }) {
  const result = await rpc<Array<{ ok: boolean; reason: string; result_order_number: string | null }>>("transition_market_order", {
    p_actor_id: actorId,
    p_order_id: input.orderId,
    p_next_status: input.status,
    p_reason: input.reason ?? null,
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A transição não retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number };
}

export async function updateProfile(actorId: string, profileId: string, input: { role?: BusinessRole; isActive?: boolean }) {
  const body: Record<string, unknown> = {};
  if (input.role !== undefined) body.role = input.role;
  if (input.isActive !== undefined) body.is_active = input.isActive;
  const updated = await request<BusinessProfile[]>("profiles", { method: "PATCH", query: { id: `eq.${profileId}` }, body });
  const profile = updated[0];
  if (!profile) throw new Error("Perfil não encontrado");
  await recordAudit({ actorId, action: "profile.updated", entityType: "profile", entityId: profileId, outcome: "success", metadata: body });
  return profile;
}

export async function simulatePayment(customerId: string, orderId: string) {
  const result = await rpc<Array<{ ok: boolean; reason: string; result_order_number: string | null }>>("simulate_market_payment", {
    p_customer_id: customerId,
    p_order_id: orderId,
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A simulação não retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number, message: outcome.reason };
}

export async function confirmPickupPayment(actorId: string, orderId: string) {
  const result = await rpc<Array<{ ok: boolean; reason: string; result_order_number: string | null }>>("confirm_pickup_payment", {
    p_actor_id: actorId,
    p_order_id: orderId,
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A confirmação não retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number, message: outcome.reason };
}

export async function expireReservations() {
  const result = await rpc<Array<{ expired_count: number }>>("expire_market_reservations", { p_now: new Date().toISOString() });
  return { expiredCount: result[0]?.expired_count ?? 0 };
}

export async function rotatePickupToken(actorId: string, orderId: string) {
  const token = createPickupToken();
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  const result = await rpc<Array<{ ok: boolean; reason: string; result_order_number: string | null }>>("rotate_pickup_token", {
    p_actor_id: actorId,
    p_order_id: orderId,
    p_token_hash: hashToken(token),
    p_token_preview: `${token.slice(0, 9)}••••${token.slice(-4)}`,
    p_token_ciphertext: encryptToken(token),
    p_expires_at: expiresAt.toISOString(),
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A recuperação não retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number, token, expiresAt: expiresAt.toISOString() };
}

export async function listCustomerNotifications(profileId: string) {
  return request<NotificationRow[]>("notifications", {
    query: { profile_id: `eq.${profileId}`, select: "id,profile_id,order_id,event_type,title,body,read_at,created_at", order: "created_at.desc", limit: "50" },
  });
}

export async function markNotificationRead(profileId: string, notificationId: string) {
  const result = await rpc<boolean[]>("mark_market_notification_read", { p_actor_id: profileId, p_notification_id: notificationId });
  return Boolean(result[0]);
}

export async function listMarketSettings() {
  return request<MarketSettingRow[]>("market_settings", {
    query: { select: "key,value,description,updated_by,updated_at", order: "key.asc", limit: "100" },
  });
}

export async function setMarketSetting(actorId: string, input: { key: string; value: Record<string, unknown>; description?: string }) {
  const result = await rpc<boolean[]>("set_market_setting", {
    p_actor_id: actorId,
    p_key: input.key,
    p_value: input.value,
    p_description: input.description ?? null,
  });
  if (!result[0]) throw new Error("Configuração não pôde ser salva");
  return { key: input.key };
}

export async function updateOrderItemFulfillment(actorId: string, input: { orderItemId: string; status: "pending" | "separated" | "unavailable" | "cancelled"; fulfilledQuantity: number }) {
  const result = await rpc<Array<{ ok: boolean; reason: string }>>("update_order_item_fulfillment", {
    p_actor_id: actorId,
    p_order_item_id: input.orderItemId,
    p_status: input.status,
    p_fulfilled_quantity: input.fulfilledQuantity,
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A atualização do item não retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { message: outcome.reason };
}

export async function listOrderReturns() {
  return request<Array<{ id: string; order_id: string; requested_by: string; status: string; reason: string; amount_cents: number; decided_by: string | null; decided_at: string | null; completed_at: string | null; created_at: string; updated_at: string }>>("order_returns", {
    query: { select: "id,order_id,requested_by,status,reason,amount_cents,decided_by,decided_at,completed_at,created_at,updated_at", order: "created_at.desc", limit: "100" },
  });
}
