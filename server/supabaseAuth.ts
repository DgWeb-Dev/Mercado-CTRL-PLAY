import type { Express, Request, Response } from "express";
import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";
import { ENV } from "./_core/env";

type SupabaseAuthUser = { id: string; email?: string | null; user_metadata?: { full_name?: string | null } };
type SupabaseAuthResponse = { access_token?: string; user?: SupabaseAuthUser; id?: string; email?: string | null; msg?: string; error_code?: string; error_description?: string };

function authEndpoint(path: string) {
  if (!ENV.supabaseUrl || !ENV.supabaseServiceRoleKey) throw new Error("Supabase Auth não está configurado no servidor");
  return `${ENV.supabaseUrl.replace(/\/$/, "")}/auth/v1${path}`;
}

async function supabaseAuthRequest(path: string, body: Record<string, unknown>): Promise<SupabaseAuthResponse> {
  const response = await fetch(authEndpoint(path), {
    method: "POST",
    headers: { apikey: ENV.supabaseServiceRoleKey, Authorization: `Bearer ${ENV.supabaseServiceRoleKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  let data: SupabaseAuthResponse = {};
  try { data = raw ? JSON.parse(raw) as SupabaseAuthResponse : {}; } catch { data = { msg: raw }; }
  if (!response.ok) {
    const message = data.error_code === "email_not_confirmed" ? "Confirme seu e-mail antes de entrar." : data.msg || data.error_description || "Não foi possível autenticar esta conta.";
    throw new Error(message);
  }
  return data;
}

function getUser(data: SupabaseAuthResponse): SupabaseAuthUser {
  const user = data.user ?? (data.id ? { id: data.id, email: data.email } : undefined);
  if (!user?.id) throw new Error("O Supabase não retornou a identidade da conta");
  return user;
}

async function finishLogin(req: Request, res: Response, authUser: SupabaseAuthUser) {
  const openId = `supabase:${authUser.id}`;
  const name = authUser.user_metadata?.full_name?.trim() || authUser.email?.split("@")[0] || "Cliente";
  const sessionToken = await sdk.createSessionToken(openId, { name, email: authUser.email ?? null, expiresInMs: ONE_YEAR_MS });
  const cookieOptions = getSessionCookieOptions(req);
  res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
}

function readCredentials(req: Request) {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Informe um e-mail válido.");
  if (password.length < 6 || password.length > 128) throw new Error("A senha deve ter entre 6 e 128 caracteres.");
  return { email, password };
}

export function registerSupabaseAuthRoutes(app: Express) {
  app.post("/api/auth/signup", async (req, res) => {
    try {
      const { email, password } = readCredentials(req);
      const fullName = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
      const result = await supabaseAuthRequest("/signup", { email, password, data: { full_name: fullName || null } });
      if (!result.access_token) return res.json({ ok: true, needsEmailConfirmation: true });
      const user = getUser(result);
      await finishLogin(req, res, user);
      return res.json({ ok: true, needsEmailConfirmation: false });
    } catch (error) {
      return res.status(400).json({ ok: false, error: error instanceof Error ? error.message : "Não foi possível criar a conta." });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    try {
      const { email, password } = readCredentials(req);
      const result = await supabaseAuthRequest("/token?grant_type=password", { email, password });
      await finishLogin(req, res, getUser(result));
      return res.json({ ok: true });
    } catch (error) {
      return res.status(401).json({ ok: false, error: error instanceof Error ? error.message : "E-mail ou senha inválidos." });
    }
  });
}
