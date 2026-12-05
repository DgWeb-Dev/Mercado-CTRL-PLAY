import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { confirmPickupPayment, createOrder, simulatePayment } from "./supabase";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("contratos do Mercado CTRL+PLAY", () => {
  it("envia pay_in_app ao RPC sem inventar transação externa", async () => {
    vi.stubEnv("SUPABASE_URL", "https://supabase.example");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test");
    vi.stubEnv("PICKUP_TOKEN_SECRET", "token-secret-test");
    let tokenCiphertext = "";
    let createBody: Record<string, unknown> = {};
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/rpc/create_market_order")) {
        createBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        tokenCiphertext = String(createBody.p_token_ciphertext);
        return new Response(JSON.stringify([{ order_id: "00000000-0000-0000-0000-000000000001", order_number: "CTRL-TEST-001", created: true }]));
      }
      if (url.includes("/orders?")) {
        return new Response(JSON.stringify([{ id: "00000000-0000-0000-0000-000000000001", order_number: "CTRL-TEST-001", customer_id: "00000000-0000-0000-0000-000000000002", status: "pending_payment", payment_method: "pay_in_app", payment_status: "pending", subtotal_cents: 1250, discount_cents: 0, total_cents: 1250, reservation_expires_at: "2026-12-07T00:00:00.000Z", placed_at: "2026-12-05T00:00:00.000Z", updated_at: "2026-12-05T00:00:00.000Z" }]));
      }
      if (url.includes("/pickup_tokens?")) {
        return new Response(JSON.stringify([{ id: "00000000-0000-0000-0000-000000000003", order_id: "00000000-0000-0000-0000-000000000001", token_hash: "hash", token_preview: "CTRL-••••001", token_ciphertext: tokenCiphertext, expires_at: "2026-12-07T00:00:00.000Z", used_at: null, revoked_at: null }]));
      }
      throw new Error(`chamada inesperada: ${url}`);
    }));

    const result = await createOrder("00000000-0000-0000-0000-000000000002", {
      items: [{ productId: "00000000-0000-0000-0000-000000000004", quantity: 1 }],
      paymentMethod: "pay_in_app",
    });

    expect(createBody?.p_payment_method).toBe("pay_in_app");
    expect(createBody?.p_client_request_id).toBeTypeOf("string");
    expect(createBody?.p_token_hash).toBeTypeOf("string");
    expect(result.order.payment_status).toBe("pending");
    expect(result.token).toMatch(/^CTRL-/);
  });

  it("mantém o contrato de confirmação simulada e presencial separado", async () => {
    vi.stubEnv("SUPABASE_URL", "https://supabase.example");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test");
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      const body = JSON.parse(String(init?.body));
      if (url.includes("simulate_market_payment")) {
        expect(body).toMatchObject({ p_customer_id: "customer", p_order_id: "order" });
        return new Response(JSON.stringify([{ ok: true, reason: "Pagamento simulado aprovado", result_order_number: "CTRL-1" }]));
      }
      if (url.includes("confirm_pickup_payment")) {
        expect(body).toMatchObject({ p_actor_id: "employee", p_order_id: "order" });
        return new Response(JSON.stringify([{ ok: true, reason: "Pagamento presencial confirmado", result_order_number: "CTRL-1" }]));
      }
      throw new Error(`chamada inesperada: ${url}`);
    }));

    await expect(simulatePayment("customer", "order")).resolves.toMatchObject({ orderNumber: "CTRL-1" });
    await expect(confirmPickupPayment("employee", "order")).resolves.toMatchObject({ orderNumber: "CTRL-1" });
    expect(calls.some(url => url.includes("simulate_market_payment"))).toBe(true);
    expect(calls.some(url => url.includes("confirm_pickup_payment"))).toBe(true);
  });

  it("documenta no SQL que token, pagamento e retirada não são a mesma operação", () => {
    const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/0005_market_completion_foundation.sql"), "utf8");
    expect(sql).toContain("provider = 'temporary_simulation'");
    expect(sql).toContain("provider = 'cash_at_pickup'");
    expect(sql).toContain("v_order.payment_status <> 'paid'");
    expect(sql).toContain("payment_status = 'paid'");
    expect(sql).toContain("revoked_at");
    expect(sql).toContain("expire_market_reservations");
    expect(sql).not.toMatch(/\b(drop|truncate)\b/i);
  });
});
