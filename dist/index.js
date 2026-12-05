// server/_core/index.ts
import "dotenv/config";
import express2 from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";

// shared/const.ts
var COOKIE_NAME = "webdev_app_session";
var ONE_YEAR_MS = 1e3 * 60 * 60 * 24 * 365;
var AXIOS_TIMEOUT_MS = 3e4;
var UNAUTHED_ERR_MSG = "Please login (10001)";
var NOT_ADMIN_ERR_MSG = "You do not have required permission (10002)";
var OAUTH_STATE_COOKIE = "__Host-oauth_state";
var decodeOAuthState = (state) => {
  let decoded;
  try {
    decoded = atob(state);
  } catch {
    return { redirectUri: "" };
  }
  try {
    const parsed = JSON.parse(decoded);
    if (parsed && typeof parsed.redirectUri === "string") return parsed;
  } catch {
  }
  return { redirectUri: decoded };
};

// server/_core/oauth.ts
import { parse as parseCookieHeader2 } from "cookie";

// server/db.ts
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";

// drizzle/schema.ts
import { int, mysqlEnum, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";
var users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull()
});

// server/_core/env.ts
var ENV = {
  get appId() {
    return process.env.MANUS_PROJECT_ID ?? "";
  },
  get cookieSecret() {
    return process.env.APP_SESSION_SECRET ?? "";
  },
  get databaseUrl() {
    return process.env.DATABASE_URL ?? "";
  },
  get oAuthServerUrl() {
    return process.env.MANUS_OAUTH_API_URL ?? "";
  },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() {
    return process.env.OWNER_OPEN_ID ?? "";
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
  get forgeApiUrl() {
    return process.env.MANUS_API_URL ?? "";
  },
  get forgeApiKey() {
    return process.env.MANUS_API_KEY ?? "";
  },
  get supabaseUrl() {
    return process.env.SUPABASE_URL ?? "";
  },
  get supabaseServiceRoleKey() {
    return process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  },
  get pickupTokenSecret() {
    return process.env.PICKUP_TOKEN_SECRET ?? "";
  }
};

// server/db.ts
var IDLE_TIMEOUT_MS = 24e4;
var CONNECTION_LOST_CODES = /* @__PURE__ */ new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "EPIPE"]);
function isConnectionLost(error) {
  const code = error?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}
function isReadStatement(query) {
  const sql = typeof query === "string" ? query : query?.sql;
  return typeof sql === "string" && /^\s*(select|show)\b/i.test(sql);
}
function createDb(uri) {
  const pool = mysql.createPool({
    uri,
    connectionLimit: 10,
    // mysql2 closes idle connections only when maxIdle is below connectionLimit.
    maxIdle: 5,
    idleTimeout: IDLE_TIMEOUT_MS
  });
  for (const method of ["query", "execute"]) {
    const run = pool[method].bind(pool);
    const runWithRetry = async (...args) => {
      try {
        return await run(...args);
      } catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }
  return drizzle(pool);
}
var _db = null;
async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = createDb(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}
async function upsertUser(user) {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }
  const db = await getDb();
  if (!db) {
    throw new Error("Database is not available");
  }
  try {
    const values = {
      openId: user.openId
    };
    const updateSet = {};
    const textFields = ["name", "email", "loginMethod"];
    const assignNullable = (field) => {
      const value = user[field];
      if (value === void 0) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };
    textFields.forEach(assignNullable);
    if (user.lastSignedIn !== void 0) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== void 0) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }
    if (!values.lastSignedIn) {
      values.lastSignedIn = /* @__PURE__ */ new Date();
    }
    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = /* @__PURE__ */ new Date();
    }
    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: updateSet
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}
async function getUserByOpenId(openId) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return void 0;
  }
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : void 0;
}

// server/_core/cookies.ts
function getSessionCookieOptions(_req) {
  return { httpOnly: true, path: "/", sameSite: "none", secure: true };
}

// shared/_core/errors.ts
var HttpError = class extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.name = "HttpError";
  }
};
var ForbiddenError = (msg) => new HttpError(403, msg);

// server/_core/sdk.ts
import axios from "axios";
import { parse as parseCookieHeader } from "cookie";
import { SignJWT, jwtVerify } from "jose";
var isNonEmptyString = (value) => typeof value === "string" && value.length > 0;
var EXCHANGE_TOKEN_PATH = `/webdev.v1.WebDevAuthPublicService/ExchangeToken`;
var GET_USER_INFO_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfo`;
var GET_USER_INFO_WITH_JWT_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`;
var OAuthService = class {
  constructor(client) {
    this.client = client;
    console.log("[OAuth] Initialized with baseURL:", ENV.oAuthServerUrl);
    if (!ENV.oAuthServerUrl) {
      console.error(
        "[OAuth] ERROR: MANUS_OAUTH_API_URL is not configured! Set MANUS_OAUTH_API_URL environment variable."
      );
    }
  }
  decodeState(state) {
    return decodeOAuthState(state).redirectUri;
  }
  async getTokenByCode(code, state) {
    const payload = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state)
    };
    const { data } = await this.client.post(
      EXCHANGE_TOKEN_PATH,
      payload
    );
    return data;
  }
  async getUserInfoByToken(token) {
    const { data } = await this.client.post(
      GET_USER_INFO_PATH,
      {
        accessToken: token.accessToken
      }
    );
    return data;
  }
};
var createOAuthHttpClient = () => axios.create({
  baseURL: ENV.oAuthServerUrl,
  timeout: AXIOS_TIMEOUT_MS
});
var SDKServer = class {
  client;
  oauthService;
  constructor(client = createOAuthHttpClient()) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }
  deriveLoginMethod(platforms, fallback) {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms) || platforms.length === 0) return null;
    const set = new Set(
      platforms.filter((p) => typeof p === "string")
    );
    if (set.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (set.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (set.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (set.has("REGISTERED_PLATFORM_MICROSOFT") || set.has("REGISTERED_PLATFORM_AZURE"))
      return "microsoft";
    if (set.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    const first = Array.from(set)[0];
    return first ? first.toLowerCase() : null;
  }
  /**
   * Exchange OAuth authorization code for access token
   * @example
   * const tokenResponse = await sdk.exchangeCodeForToken(code, state);
   */
  async exchangeCodeForToken(code, state) {
    return this.oauthService.getTokenByCode(code, state);
  }
  /**
   * Get user information using access token
   * @example
   * const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
   */
  async getUserInfo(accessToken) {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken
    });
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  parseCookies(cookieHeader) {
    if (!cookieHeader) {
      return /* @__PURE__ */ new Map();
    }
    const parsed = parseCookieHeader(cookieHeader);
    return new Map(Object.entries(parsed));
  }
  getSessionSecret() {
    const secret = ENV.cookieSecret;
    if (!secret) throw new Error("APP_SESSION_SECRET is unavailable");
    return new TextEncoder().encode(secret);
  }
  /**
   * Create a session token for a Manus user openId
   * @example
   * const sessionToken = await sdk.createSessionToken(userInfo.openId);
   */
  async createSessionToken(openId, options = {}) {
    return this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || "",
        email: options.email ?? null
      },
      options
    );
  }
  async signSession(payload, options = {}) {
    const issuedAt = Date.now();
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    const expirationSeconds = Math.floor((issuedAt + expiresInMs) / 1e3);
    const secretKey = this.getSessionSecret();
    return new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name,
      email: payload.email ?? null
    }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setIssuedAt(Math.floor(issuedAt / 1e3)).setExpirationTime(expirationSeconds).sign(secretKey);
  }
  async verifySession(cookieValue) {
    if (!cookieValue) {
      console.warn("[Auth] Missing session cookie");
      return null;
    }
    try {
      const secretKey = this.getSessionSecret();
      const { payload } = await jwtVerify(cookieValue, secretKey, {
        algorithms: ["HS256"]
      });
      const { openId, appId, name } = payload;
      if (!isNonEmptyString(openId) || (!isNonEmptyString(appId) || appId !== ENV.appId) || typeof name !== "string") {
        console.warn("[Auth] Session payload missing required fields");
        return null;
      }
      return {
        openId,
        appId,
        name,
        email: typeof payload.email === "string" ? String(payload.email) : null
      };
    } catch (error) {
      console.warn("[Auth] Session verification failed", String(error));
      return null;
    }
  }
  async getUserInfoWithJwt(jwtToken) {
    const payload = {
      jwtToken,
      projectId: ENV.appId
    };
    const { data } = await this.client.post(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  async authenticateRequest(req) {
    const cookies = this.parseCookies(req.headers.cookie);
    let sessionToken = cookies.get(COOKIE_NAME);
    if (!sessionToken && req.path.startsWith("/api/scheduled/")) {
      const ticket = cookies.get("app_session_id");
      const identity = await this.verifySession(ticket);
      if (identity?.openId.startsWith(CRON_OPEN_ID_PREFIX)) sessionToken = ticket;
    }
    if (!sessionToken) {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        sessionToken = authHeader.slice(7);
      }
    }
    const session = await this.verifySession(sessionToken);
    if (!session) {
      throw ForbiddenError("Invalid session cookie");
    }
    if (session.openId.startsWith(CRON_OPEN_ID_PREFIX)) {
      const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
      const taskUid = userInfo.taskUid ?? null;
      if (!taskUid) {
        throw ForbiddenError("Cron session missing task_uid");
      }
      return buildCronUser(userInfo);
    }
    const sessionUserId = session.openId;
    const signedInAt = /* @__PURE__ */ new Date();
    let user = await getUserByOpenId(sessionUserId);
    if (sessionUserId.startsWith("supabase:")) {
      return {
        id: -1,
        openId: sessionUserId,
        name: session.name || null,
        email: session.email ?? null,
        loginMethod: "email",
        role: "user",
        createdAt: signedInAt,
        updatedAt: signedInAt,
        lastSignedIn: signedInAt
      };
    }
    if (!user && !sessionUserId.startsWith("supabase:")) {
      try {
        const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
        await upsertUser({
          openId: userInfo.openId,
          name: userInfo.name || null,
          email: userInfo.email ?? null,
          loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
          lastSignedIn: signedInAt
        });
        user = await getUserByOpenId(userInfo.openId);
      } catch (error) {
        console.error("[Auth] Failed to sync user from OAuth:", error);
        throw ForbiddenError("Failed to sync user info");
      }
    }
    if (!user) {
      throw ForbiddenError("User not found");
    }
    await upsertUser({
      openId: user.openId,
      lastSignedIn: signedInAt
    });
    return user;
  }
};
var CRON_OPEN_ID_PREFIX = "cron_";
function buildCronUser(userInfo) {
  const now = /* @__PURE__ */ new Date();
  return {
    id: -1,
    openId: userInfo.openId,
    name: userInfo.name || "Manus Scheduled Task",
    email: null,
    loginMethod: null,
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
    taskUid: userInfo.taskUid ?? void 0,
    isCron: true
  };
}
var sdk = new SDKServer();

// server/_core/oauth.ts
function getQueryParam(req, key) {
  const value = req.query[key];
  return typeof value === "string" ? value : void 0;
}
function registerOAuthRoutes(app) {
  app.get("/api/oauth/callback", async (req, res) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");
    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }
    const { nonce } = decodeOAuthState(state);
    const expectedNonce = parseCookieHeader2(req.headers.cookie ?? "")[OAUTH_STATE_COOKIE];
    if (!nonce || nonce !== expectedNonce) {
      res.status(403).json({ error: "invalid oauth state" });
      return;
    }
    res.clearCookie(OAUTH_STATE_COOKIE, { path: "/", secure: true, sameSite: "none" });
    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, state);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
      if (!userInfo.openId) {
        res.status(400).json({ error: "openId missing from user info" });
        return;
      }
      await upsertUser({
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
        lastSignedIn: /* @__PURE__ */ new Date()
      });
      const sessionToken = await sdk.createSessionToken(userInfo.openId, {
        name: userInfo.name || "",
        expiresInMs: ONE_YEAR_MS
      });
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
      res.redirect(302, "/");
    } catch (error) {
      console.error("[OAuth] Callback failed", error instanceof Error ? error.message : "unknown error");
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });
}

// server/supabaseAuth.ts
function authEndpoint(path3) {
  if (!ENV.supabaseUrl || !ENV.supabaseServiceRoleKey) throw new Error("Supabase Auth n\xE3o est\xE1 configurado no servidor");
  return `${ENV.supabaseUrl.replace(/\/$/, "")}/auth/v1${path3}`;
}
async function supabaseAuthRequest(path3, body) {
  const response = await fetch(authEndpoint(path3), {
    method: "POST",
    headers: { apikey: ENV.supabaseServiceRoleKey, Authorization: `Bearer ${ENV.supabaseServiceRoleKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  let data = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    data = { msg: raw };
  }
  if (!response.ok) {
    const message = data.error_code === "email_not_confirmed" ? "Confirme seu e-mail antes de entrar." : data.msg || data.error_description || "N\xE3o foi poss\xEDvel autenticar esta conta.";
    throw new Error(message);
  }
  return data;
}
function getUser(data) {
  const user = data.user ?? (data.id ? { id: data.id, email: data.email } : void 0);
  if (!user?.id) throw new Error("O Supabase n\xE3o retornou a identidade da conta");
  return user;
}
async function finishLogin(req, res, authUser) {
  const openId = `supabase:${authUser.id}`;
  const name = authUser.user_metadata?.full_name?.trim() || authUser.email?.split("@")[0] || "Cliente";
  const sessionToken = await sdk.createSessionToken(openId, { name, email: authUser.email ?? null, expiresInMs: ONE_YEAR_MS });
  const cookieOptions = getSessionCookieOptions(req);
  res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
}
function readCredentials(req) {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Informe um e-mail v\xE1lido.");
  if (password.length < 6 || password.length > 128) throw new Error("A senha deve ter entre 6 e 128 caracteres.");
  return { email, password };
}
function registerSupabaseAuthRoutes(app) {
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
      return res.status(400).json({ ok: false, error: error instanceof Error ? error.message : "N\xE3o foi poss\xEDvel criar a conta." });
    }
  });
  app.post("/api/auth/login", async (req, res) => {
    try {
      const { email, password } = readCredentials(req);
      const result = await supabaseAuthRequest("/token?grant_type=password", { email, password });
      await finishLogin(req, res, getUser(result));
      return res.json({ ok: true });
    } catch (error) {
      return res.status(401).json({ ok: false, error: error instanceof Error ? error.message : "E-mail ou senha inv\xE1lidos." });
    }
  });
}

// server/_core/publicConfig.ts
function publicPlatformConfig(env = process.env) {
  return {
    projectId: env.MANUS_PROJECT_ID ?? "",
    oauthPortalUrl: env.MANUS_OAUTH_PORTAL_URL ?? "",
    apiUrl: env.MANUS_API_URL ?? "",
    apiBrowserKey: env.MANUS_API_BROWSER_KEY ?? ""
  };
}
function publicPlatformScript(env = process.env) {
  const json = JSON.stringify(publicPlatformConfig(env)).replaceAll("<", "\\u003c");
  return `window.__MANUS_CONFIG__=${json};`;
}

// server/routers.ts
import { TRPCError as TRPCError3 } from "@trpc/server";
import { z as z2 } from "zod";

// server/_core/trpc.ts
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
var t = initTRPC.context().create({
  transformer: superjson
});
var router = t.router;
var publicProcedure = t.procedure;
var requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user || !ctx.user.profile.is_active) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({
    ctx: {
      ...ctx,
      user: ctx.user
    }
  });
});
var protectedProcedure = t.procedure.use(requireUser);
var customerProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || !ctx.user.profile.is_active || ctx.user.profile.role !== "customer") {
      throw new TRPCError({ code: "FORBIDDEN", message: "A \xE1rea do cliente exige um perfil customer ativo (10003)" });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user
      }
    });
  })
);
var adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || !ctx.user.profile.is_active || ctx.user.profile.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user
      }
    });
  })
);
var employeeProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || !ctx.user.profile.is_active || !["employee", "admin"].includes(ctx.user.profile.role)) {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user
      }
    });
  })
);

// server/supabase.ts
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
function getSecret() {
  const secret = ENV.pickupTokenSecret || ENV.cookieSecret || ENV.supabaseServiceRoleKey;
  if (!secret) throw new Error("A token secret is not configured");
  return secret;
}
function requireSupabase() {
  if (!ENV.supabaseUrl || !ENV.supabaseServiceRoleKey) {
    throw new Error("Supabase is not configured");
  }
  return { url: ENV.supabaseUrl.replace(/\/$/, ""), key: ENV.supabaseServiceRoleKey };
}
async function request(table, options = {}) {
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
      Prefer: options.prefer ?? "return=representation"
    },
    body: options.body === void 0 ? void 0 : JSON.stringify(options.body)
  });
  const raw = await response.text();
  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
  }
  if (!response.ok) {
    const message = typeof data === "object" && data && "message" in data ? String(data.message) : `Supabase request failed (${response.status})`;
    throw new Error(message);
  }
  return data;
}
async function rpc(functionName, body) {
  return request(`rpc/${functionName}`, { method: "POST", body, prefer: "return=representation" });
}
async function recordAudit(input) {
  await request("audit_logs", {
    method: "POST",
    prefer: "return=minimal",
    body: {
      actor_id: input.actorId ?? null,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      outcome: input.outcome,
      metadata: input.metadata ?? {}
    }
  }).catch(() => void 0);
}
function hashToken(token) {
  return createHmac("sha256", getSecret()).update(token.trim()).digest("hex");
}
function encryptToken(token) {
  const key = createHash("sha256").update(getSecret()).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}
function decryptToken(ciphertext) {
  const key = createHash("sha256").update(getSecret()).digest();
  const payload = Buffer.from(ciphertext, "base64url");
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const encrypted = payload.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
function createPickupToken() {
  return `CTRL-${randomBytes(24).toString("base64url").toUpperCase()}`;
}
async function ensureBusinessProfile(user) {
  const found = await request("profiles", {
    query: {
      manus_open_id: `eq.${user.openId}`,
      select: "id,manus_open_id,full_name,email,phone,role,is_active",
      limit: "1"
    }
  });
  if (found[0]) return found[0];
  if (user.email) {
    const byEmail = await request("profiles", {
      query: {
        email: `eq.${user.email}`,
        select: "id,manus_open_id,full_name,email,phone,role,is_active",
        limit: "1"
      }
    });
    if (byEmail[0]) {
      const linked = await request("profiles", {
        method: "PATCH",
        query: { id: `eq.${byEmail[0].id}` },
        body: { manus_open_id: user.openId, full_name: user.name ?? byEmail[0].full_name, email: user.email }
      });
      return linked[0] ?? { ...byEmail[0], manus_open_id: user.openId, full_name: user.name ?? byEmail[0].full_name, email: user.email };
    }
  }
  const created = await request("profiles", {
    method: "POST",
    query: { on_conflict: "manus_open_id" },
    prefer: "resolution=merge-duplicates,return=representation",
    body: {
      manus_open_id: user.openId,
      full_name: user.name ?? null,
      email: user.email ?? null,
      role: "customer"
    }
  });
  if (!created[0]) throw new Error("Supabase did not return the new profile");
  return created[0];
}
async function listProducts(includeInactive = false) {
  const query = {
    select: "id,category_id,name,slug,description,sku,image_url,price_cents,compare_at_price_cents,unit,is_active",
    order: "name.asc",
    limit: "100"
  };
  if (!includeInactive) query.is_active = "eq.true";
  return request("products", { query });
}
async function listCategories(includeInactive = false) {
  const query = { select: "id,name,slug,description,sort_order,is_active", order: "sort_order.asc,name.asc", limit: "100" };
  if (!includeInactive) query.is_active = "eq.true";
  return request("categories", { query });
}
async function listCustomerOrders(profileId) {
  const orders = await request("orders", {
    query: {
      customer_id: `eq.${profileId}`,
      select: "id,order_number,customer_id,status,payment_method,payment_status,subtotal_cents,discount_cents,total_cents,reservation_expires_at,placed_at,updated_at",
      order: "placed_at.desc",
      limit: "50"
    }
  });
  if (orders.length === 0) return [];
  const ids = orders.map((order) => order.id).join(",");
  const [items, tokens, payments] = await Promise.all([
    request("order_items", {
      query: { order_id: `in.(${ids})`, select: "order_id,product_name,quantity,unit,unit_price_cents,total_price_cents", order: "created_at.asc", limit: "500" }
    }),
    request("pickup_tokens", {
      query: { order_id: `in.(${ids})`, select: "id,order_id,token_hash,token_preview,token_ciphertext,expires_at,used_at,revoked_at", order: "created_at.desc", limit: "100" }
    }),
    request("payments", {
      query: { order_id: `in.(${ids})`, select: "order_id,provider,provider_payment_id,amount_cents,status,paid_at,confirmed_by,confirmed_at", limit: "100" }
    })
  ]);
  return orders.map((order) => {
    const token = tokens.find((item) => item.order_id === order.id);
    const payment = payments.find((item) => item.order_id === order.id);
    return {
      ...order,
      items: items.filter((item) => item.order_id === order.id),
      payment,
      pickupToken: token?.token_ciphertext ? decryptToken(token.token_ciphertext) : null,
      pickupTokenPreview: token?.token_preview ?? null,
      pickupTokenExpiresAt: token?.expires_at ?? null,
      pickupTokenUsedAt: token?.used_at ?? null,
      pickupTokenRevokedAt: token?.revoked_at ?? null
    };
  });
}
async function createOrder(profileId, input) {
  if (input.items.length === 0 || input.items.length > 30) throw new Error("O pedido precisa ter entre 1 e 30 itens diferentes");
  const normalized = input.items.map((item) => ({ productId: item.productId, quantity: Math.floor(item.quantity) }));
  if (normalized.some((item) => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99)) throw new Error("Quantidade de item inv\xE1lida");
  const token = createPickupToken();
  const now = /* @__PURE__ */ new Date();
  const expiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1e3);
  const orderNumber = `CTRL-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
  const rpcResult = await rpc("create_market_order", {
    p_customer_id: profileId,
    p_items: normalized,
    p_payment_method: input.paymentMethod,
    p_customer_notes: input.customerNotes ?? null,
    p_order_number: orderNumber,
    p_client_request_id: input.clientRequestId ?? randomBytes(16).toString("hex"),
    p_token_hash: hashToken(token),
    p_token_preview: `${token.slice(0, 9)}\u2022\u2022\u2022\u2022${token.slice(-4)}`,
    p_token_ciphertext: encryptToken(token),
    p_expires_at: expiresAt.toISOString()
  });
  const result = rpcResult[0];
  if (!result) throw new Error("N\xE3o foi poss\xEDvel criar o pedido");
  const [orders, tokens] = await Promise.all([
    request("orders", {
      query: { id: `eq.${result.order_id}`, select: "id,order_number,customer_id,status,payment_method,payment_status,subtotal_cents,discount_cents,total_cents,reservation_expires_at,placed_at,updated_at", limit: "1" }
    }),
    request("pickup_tokens", {
      query: { order_id: `eq.${result.order_id}`, select: "id,order_id,token_hash,token_preview,token_ciphertext,expires_at,used_at,revoked_at", limit: "1" }
    })
  ]);
  const order = orders[0];
  const persistedToken = tokens[0];
  if (!order || !persistedToken) throw new Error("Pedido criado sem token de retirada persistido");
  return {
    order,
    token: persistedToken.token_ciphertext ? decryptToken(persistedToken.token_ciphertext) : token,
    expiresAt: persistedToken.expires_at,
    idempotentReplay: !result.created
  };
}
async function listPickupQueue() {
  const orders = await request("orders", {
    query: {
      status: "in.(confirmed,preparing,ready_for_pickup)",
      select: "id,order_number,customer_id,status,payment_method,payment_status,total_cents,reservation_expires_at,placed_at,updated_at",
      order: "updated_at.asc",
      limit: "100"
    }
  });
  if (orders.length === 0) return [];
  const profileIds = [...new Set(orders.map((order) => order.customer_id))].join(",");
  const orderIds = orders.map((order) => order.id).join(",");
  const [profiles, items] = await Promise.all([
    request("profiles", {
      query: { id: `in.(${profileIds})`, select: "id,full_name,email,phone", limit: "100" }
    }),
    request("order_items", {
      query: { order_id: `in.(${orderIds})`, select: "id,order_id,product_name,quantity,fulfilled_quantity,fulfillment_status", order: "created_at.asc", limit: "500" }
    })
  ]);
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  return orders.map((order) => ({ ...order, customer: profileById.get(order.customer_id) ?? null, items: items.filter((item) => item.order_id === order.id) }));
}
async function validatePickup(profileId, rawToken) {
  const candidate = rawToken.trim().toUpperCase();
  if (candidate.length < 12) {
    await recordAudit({ actorId: profileId, action: "pickup.validation_failed", entityType: "pickup_token", outcome: "failure", metadata: { reason: "Token incompleto" } });
    return { ok: false, reason: "Token incompleto" };
  }
  const result = await rpc("consume_pickup_token", {
    p_actor_id: profileId,
    p_token_hash: hashToken(candidate),
    p_now: (/* @__PURE__ */ new Date()).toISOString()
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A valida\xE7\xE3o n\xE3o retornou um resultado");
  return outcome.ok ? { ok: true, orderNumber: outcome.result_order_number ?? "" } : { ok: false, reason: outcome.reason };
}
async function getAdminOverview() {
  const [orders, products, profiles] = await Promise.all([
    request("orders", { query: { select: "status,payment_status,total_cents", order: "placed_at.desc", limit: "500" } }),
    request("products", { query: { select: "id,is_active", limit: "500" } }),
    request("profiles", { query: { select: "id,role,is_active", limit: "500" } })
  ]);
  return {
    ordersTotal: orders.length,
    readyForPickup: orders.filter((order) => order.status === "ready_for_pickup").length,
    pendingPayment: orders.filter((order) => order.payment_status === "pending").length,
    revenueCents: orders.filter((order) => order.payment_status === "paid").reduce((sum, order) => sum + order.total_cents, 0),
    activeProducts: products.filter((product) => product.is_active).length,
    activeProfiles: profiles.filter((profile) => profile.is_active).length,
    employees: profiles.filter((profile) => profile.role === "employee" || profile.role === "admin").length
  };
}
async function listAdminOrders(filters = {}) {
  const query = {
    select: "id,order_number,customer_id,status,payment_method,payment_status,subtotal_cents,discount_cents,total_cents,reservation_expires_at,placed_at,updated_at",
    order: "updated_at.desc",
    limit: "100"
  };
  if (filters.status && filters.status !== "all") query.status = `eq.${filters.status}`;
  if (filters.search?.trim()) query.order_number = `ilike.*${filters.search.trim().replace(/[,*()]/g, "")}*`;
  const orders = await request("orders", { query });
  if (orders.length === 0) return [];
  const orderIds = orders.map((order) => order.id).join(",");
  const customerIds = [...new Set(orders.map((order) => order.customer_id))].join(",");
  const [profiles, items, payments] = await Promise.all([
    request("profiles", {
      query: { id: `in.(${customerIds})`, select: "id,full_name,email,phone", limit: "100" }
    }),
    request("order_items", {
      query: { order_id: `in.(${orderIds})`, select: "order_id,product_name,quantity,unit_price_cents,total_price_cents", order: "created_at.asc", limit: "500" }
    }),
    request("payments", {
      query: { order_id: `in.(${orderIds})`, select: "order_id,provider,provider_payment_id,amount_cents,status,paid_at,confirmed_by,confirmed_at", limit: "100" }
    })
  ]);
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const paymentByOrder = new Map(payments.map((payment) => [payment.order_id, payment]));
  return orders.map((order) => ({
    ...order,
    customer: profileById.get(order.customer_id) ?? null,
    items: items.filter((item) => item.order_id === order.id),
    payment: paymentByOrder.get(order.id) ?? null
  }));
}
async function listAdminProducts() {
  const [products, inventory, categories] = await Promise.all([
    listProducts(true),
    request("inventory", {
      query: { select: "product_id,quantity,reserved_quantity,minimum_quantity", limit: "500" }
    }),
    listCategories(true)
  ]);
  const inventoryByProduct = new Map(inventory.map((item) => [item.product_id, item]));
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  return products.map((product) => ({ ...product, inventory: inventoryByProduct.get(product.id) ?? null, category: product.category_id ? categoryById.get(product.category_id) ?? null : null }));
}
async function listInventoryAdjustments(productId) {
  const query = { select: "id,product_id,quantity_delta,reason,actor_id,created_at", order: "created_at.desc", limit: "100" };
  if (productId) query.product_id = `eq.${productId}`;
  return request("inventory_adjustments", { query });
}
async function listProfiles() {
  return request("profiles", {
    query: { select: "id,manus_open_id,full_name,email,phone,role,is_active", order: "created_at.desc", limit: "100" }
  });
}
async function listAuditLogs() {
  return request("audit_logs", {
    query: { select: "id,actor_id,action,entity_type,entity_id,outcome,metadata,created_at", order: "created_at.desc", limit: "100" }
  });
}
async function createCategory(actorId, input) {
  const created = await request("categories", {
    method: "POST",
    body: { name: input.name.trim(), slug: input.slug.trim().toLowerCase(), description: input.description?.trim() || null, sort_order: input.sortOrder ?? 0, is_active: true }
  });
  const category = created[0];
  if (!category) throw new Error("N\xE3o foi poss\xEDvel criar a categoria");
  await recordAudit({ actorId, action: "category.created", entityType: "category", entityId: category.id, outcome: "success", metadata: { name: category.name } });
  return category;
}
async function updateCategory(actorId, categoryId, input) {
  const body = {};
  if (input.name !== void 0) body.name = input.name.trim();
  if (input.slug !== void 0) body.slug = input.slug.trim().toLowerCase();
  if (input.description !== void 0) body.description = input.description?.trim() || null;
  if (input.sortOrder !== void 0) body.sort_order = input.sortOrder;
  if (input.isActive !== void 0) body.is_active = input.isActive;
  const updated = await request("categories", { method: "PATCH", query: { id: `eq.${categoryId}` }, body });
  const category = updated[0];
  if (!category) throw new Error("Categoria n\xE3o encontrada");
  await recordAudit({ actorId, action: "category.updated", entityType: "category", entityId: categoryId, outcome: "success", metadata: body });
  return category;
}
async function createProduct(actorId, input) {
  const created = await request("products", {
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
      is_active: true
    }
  });
  const product = created[0];
  if (!product) throw new Error("N\xE3o foi poss\xEDvel criar o produto");
  try {
    await request("inventory", {
      method: "POST",
      body: { product_id: product.id, quantity: 0, reserved_quantity: 0, minimum_quantity: input.minimumQuantity ?? 0 }
    });
  } catch (error) {
    await request("products", { method: "DELETE", query: { id: `eq.${product.id}` }, prefer: "return=minimal" }).catch(() => void 0);
    throw error;
  }
  await recordAudit({ actorId, action: "product.created", entityType: "product", entityId: product.id, outcome: "success", metadata: { name: product.name, price_cents: product.price_cents } });
  return product;
}
async function updateProduct(actorId, productId, input) {
  const body = {};
  if (input.categoryId !== void 0) body.category_id = input.categoryId;
  if (input.name !== void 0) body.name = input.name.trim();
  if (input.slug !== void 0) body.slug = input.slug.trim().toLowerCase();
  if (input.description !== void 0) body.description = input.description?.trim() || null;
  if (input.sku !== void 0) body.sku = input.sku?.trim() || null;
  if (input.imageUrl !== void 0) body.image_url = input.imageUrl?.trim() || null;
  if (input.priceCents !== void 0) body.price_cents = input.priceCents;
  if (input.compareAtPriceCents !== void 0) body.compare_at_price_cents = input.compareAtPriceCents;
  if (input.unit !== void 0) body.unit = input.unit.trim();
  if (input.isActive !== void 0) body.is_active = input.isActive;
  const updated = await request("products", { method: "PATCH", query: { id: `eq.${productId}` }, body });
  const product = updated[0];
  if (!product) throw new Error("Produto n\xE3o encontrado");
  await recordAudit({ actorId, action: "product.updated", entityType: "product", entityId: productId, outcome: "success", metadata: body });
  return product;
}
async function adjustInventory(actorId, input) {
  const result = await rpc("adjust_market_inventory", {
    p_actor_id: actorId,
    p_product_id: input.productId,
    p_quantity_delta: input.quantityDelta,
    p_reason: input.reason
  });
  const outcome = result[0];
  if (!outcome) throw new Error("O ajuste n\xE3o retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { quantity: outcome.new_quantity, reservedQuantity: outcome.new_reserved_quantity };
}
async function transitionOrder(actorId, input) {
  const result = await rpc("transition_market_order", {
    p_actor_id: actorId,
    p_order_id: input.orderId,
    p_next_status: input.status,
    p_reason: input.reason ?? null
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A transi\xE7\xE3o n\xE3o retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number };
}
async function updateProfile(actorId, profileId, input) {
  const body = {};
  if (input.role !== void 0) body.role = input.role;
  if (input.isActive !== void 0) body.is_active = input.isActive;
  const updated = await request("profiles", { method: "PATCH", query: { id: `eq.${profileId}` }, body });
  const profile = updated[0];
  if (!profile) throw new Error("Perfil n\xE3o encontrado");
  await recordAudit({ actorId, action: "profile.updated", entityType: "profile", entityId: profileId, outcome: "success", metadata: body });
  return profile;
}
async function simulatePayment(customerId, orderId) {
  const result = await rpc("simulate_market_payment", {
    p_customer_id: customerId,
    p_order_id: orderId
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A simula\xE7\xE3o n\xE3o retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number, message: outcome.reason };
}
async function confirmPickupPayment(actorId, orderId) {
  const result = await rpc("confirm_pickup_payment", {
    p_actor_id: actorId,
    p_order_id: orderId
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A confirma\xE7\xE3o n\xE3o retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number, message: outcome.reason };
}
async function expireReservations() {
  const result = await rpc("expire_market_reservations", { p_now: (/* @__PURE__ */ new Date()).toISOString() });
  return { expiredCount: result[0]?.expired_count ?? 0 };
}
async function rotatePickupToken(actorId, orderId) {
  const token = createPickupToken();
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1e3);
  const result = await rpc("rotate_pickup_token", {
    p_actor_id: actorId,
    p_order_id: orderId,
    p_token_hash: hashToken(token),
    p_token_preview: `${token.slice(0, 9)}\u2022\u2022\u2022\u2022${token.slice(-4)}`,
    p_token_ciphertext: encryptToken(token),
    p_expires_at: expiresAt.toISOString()
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A recupera\xE7\xE3o n\xE3o retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { orderNumber: outcome.result_order_number, token, expiresAt: expiresAt.toISOString() };
}
async function listCustomerNotifications(profileId) {
  return request("notifications", {
    query: { profile_id: `eq.${profileId}`, select: "id,profile_id,order_id,event_type,title,body,read_at,created_at", order: "created_at.desc", limit: "50" }
  });
}
async function markNotificationRead(profileId, notificationId) {
  const result = await rpc("mark_market_notification_read", { p_actor_id: profileId, p_notification_id: notificationId });
  return Boolean(result[0]);
}
async function listMarketSettings() {
  return request("market_settings", {
    query: { select: "key,value,description,updated_by,updated_at", order: "key.asc", limit: "100" }
  });
}
async function setMarketSetting(actorId, input) {
  const result = await rpc("set_market_setting", {
    p_actor_id: actorId,
    p_key: input.key,
    p_value: input.value,
    p_description: input.description ?? null
  });
  if (!result[0]) throw new Error("Configura\xE7\xE3o n\xE3o p\xF4de ser salva");
  return { key: input.key };
}
async function updateOrderItemFulfillment(actorId, input) {
  const result = await rpc("update_order_item_fulfillment", {
    p_actor_id: actorId,
    p_order_item_id: input.orderItemId,
    p_status: input.status,
    p_fulfilled_quantity: input.fulfilledQuantity
  });
  const outcome = result[0];
  if (!outcome) throw new Error("A atualiza\xE7\xE3o do item n\xE3o retornou um resultado");
  if (!outcome.ok) throw new Error(outcome.reason);
  return { message: outcome.reason };
}
async function listOrderReturns() {
  return request("order_returns", {
    query: { select: "id,order_id,requested_by,status,reason,amount_cents,decided_by,decided_at,completed_at,created_at,updated_at", order: "created_at.desc", limit: "100" }
  });
}

// server/_core/systemRouter.ts
import { z } from "zod";

// server/_core/notification.ts
import { TRPCError as TRPCError2 } from "@trpc/server";
var TITLE_MAX_LENGTH = 1200;
var CONTENT_MAX_LENGTH = 2e4;
var trimValue = (value) => value.trim();
var isNonEmptyString2 = (value) => typeof value === "string" && value.trim().length > 0;
var buildEndpointUrl = (baseUrl) => {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(
    "webdevtoken.v1.WebDevService/SendNotification",
    normalizedBase
  ).toString();
};
var validatePayload = (input) => {
  if (!isNonEmptyString2(input.title)) {
    throw new TRPCError2({
      code: "BAD_REQUEST",
      message: "Notification title is required."
    });
  }
  if (!isNonEmptyString2(input.content)) {
    throw new TRPCError2({
      code: "BAD_REQUEST",
      message: "Notification content is required."
    });
  }
  const title = trimValue(input.title);
  const content = trimValue(input.content);
  if (title.length > TITLE_MAX_LENGTH) {
    throw new TRPCError2({
      code: "BAD_REQUEST",
      message: `Notification title must be at most ${TITLE_MAX_LENGTH} characters.`
    });
  }
  if (content.length > CONTENT_MAX_LENGTH) {
    throw new TRPCError2({
      code: "BAD_REQUEST",
      message: `Notification content must be at most ${CONTENT_MAX_LENGTH} characters.`
    });
  }
  return { title, content };
};
async function notifyOwner(payload) {
  const { title, content } = validatePayload(payload);
  if (!ENV.forgeApiUrl) {
    throw new TRPCError2({
      code: "INTERNAL_SERVER_ERROR",
      message: "Notification service URL is not configured."
    });
  }
  if (!ENV.forgeApiKey) {
    throw new TRPCError2({
      code: "INTERNAL_SERVER_ERROR",
      message: "Notification service API key is not configured."
    });
  }
  const endpoint = buildEndpointUrl(ENV.forgeApiUrl);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${ENV.forgeApiKey}`,
        "content-type": "application/json",
        "connect-protocol-version": "1"
      },
      body: JSON.stringify({ title, content })
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.warn(
        `[Notification] Failed to notify owner (${response.status} ${response.statusText})${detail ? `: ${detail}` : ""}`
      );
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[Notification] Error calling notification service:", error);
    return false;
  }
}

// server/_core/systemRouter.ts
var systemRouter = router({
  health: publicProcedure.input(
    z.object({
      timestamp: z.number().min(0, "timestamp cannot be negative")
    })
  ).query(() => ({
    ok: true
  })),
  notifyOwner: adminProcedure.input(
    z.object({
      title: z.string().min(1, "title is required"),
      content: z.string().min(1, "content is required")
    })
  ).mutation(async ({ input }) => {
    const delivered = await notifyOwner(input);
    return {
      success: delivered
    };
  })
});

// server/routers.ts
var appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true };
    })
  }),
  catalog: router({
    products: publicProcedure.query(() => listProducts(false)),
    categories: publicProcedure.query(() => listCategories())
  }),
  customer: router({
    orders: customerProcedure.query(({ ctx }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil de cliente n\xE3o est\xE1 pronto" });
      return listCustomerOrders(ctx.user.profileId);
    }),
    createOrder: customerProcedure.input(z2.object({
      items: z2.array(z2.object({ productId: z2.string().uuid(), quantity: z2.number().int().min(1).max(99) })).min(1).max(30),
      paymentMethod: z2.enum(["pay_at_pickup", "pay_in_app"]),
      customerNotes: z2.string().max(500).optional(),
      clientRequestId: z2.string().uuid().optional()
    })).mutation(({ ctx, input }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil de cliente n\xE3o est\xE1 pronto" });
      return createOrder(ctx.user.profileId, input);
    }),
    simulatePayment: customerProcedure.input(z2.object({ orderId: z2.string().uuid() })).mutation(({ ctx, input }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil de cliente n\xE3o est\xE1 pronto" });
      return simulatePayment(ctx.user.profileId, input.orderId);
    }),
    rotatePickupToken: customerProcedure.input(z2.object({ orderId: z2.string().uuid() })).mutation(({ ctx, input }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil de cliente n\xE3o est\xE1 pronto" });
      return rotatePickupToken(ctx.user.profileId, input.orderId);
    }),
    notifications: customerProcedure.query(({ ctx }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil de cliente n\xE3o est\xE1 pronto" });
      return listCustomerNotifications(ctx.user.profileId);
    }),
    markNotificationRead: customerProcedure.input(z2.object({ notificationId: z2.string().uuid() })).mutation(({ ctx, input }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil de cliente n\xE3o est\xE1 pronto" });
      return markNotificationRead(ctx.user.profileId, input.notificationId);
    })
  }),
  operations: router({
    queue: employeeProcedure.query(() => listPickupQueue()),
    validatePickup: employeeProcedure.input(z2.object({ token: z2.string().min(12).max(160) })).mutation(async ({ ctx, input }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil operacional n\xE3o est\xE1 pronto" });
      return validatePickup(ctx.user.profileId, input.token);
    }),
    confirmPickupPayment: employeeProcedure.input(z2.object({ orderId: z2.string().uuid() })).mutation(({ ctx, input }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil operacional n\xE3o est\xE1 pronto" });
      return confirmPickupPayment(ctx.user.profileId, input.orderId);
    }),
    updateOrderItemFulfillment: employeeProcedure.input(z2.object({ orderItemId: z2.string().uuid(), status: z2.enum(["pending", "separated", "unavailable", "cancelled"]), fulfilledQuantity: z2.number().int().min(0).max(99) })).mutation(({ ctx, input }) => {
      if (!ctx.user?.profileId) throw new TRPCError3({ code: "PRECONDITION_FAILED", message: "Perfil operacional n\xE3o est\xE1 pronto" });
      return updateOrderItemFulfillment(ctx.user.profileId, input);
    })
  }),
  admin: router({
    overview: adminProcedure.query(() => getAdminOverview()),
    products: adminProcedure.query(() => listAdminProducts()),
    categories: adminProcedure.query(() => listCategories(true)),
    orders: adminProcedure.input(z2.object({ status: z2.string().optional(), search: z2.string().max(80).optional() }).optional()).query(({ input }) => listAdminOrders(input ?? {})),
    profiles: adminProcedure.query(() => listProfiles()),
    auditLogs: adminProcedure.query(() => listAuditLogs()),
    inventoryAdjustments: adminProcedure.input(z2.object({ productId: z2.string().uuid().optional() }).optional()).query(({ input }) => listInventoryAdjustments(input?.productId)),
    settings: adminProcedure.query(() => listMarketSettings()),
    returns: adminProcedure.query(() => listOrderReturns()),
    createCategory: adminProcedure.input(z2.object({ name: z2.string().trim().min(1).max(120), slug: z2.string().trim().min(1).max(120), description: z2.string().max(500).optional(), sortOrder: z2.number().int().min(0).max(1e4).optional() })).mutation(({ ctx, input }) => createCategory(ctx.user.profileId, input)),
    updateCategory: adminProcedure.input(z2.object({ categoryId: z2.string().uuid(), name: z2.string().trim().min(1).max(120).optional(), slug: z2.string().trim().min(1).max(120).optional(), description: z2.string().max(500).nullable().optional(), sortOrder: z2.number().int().min(0).max(1e4).optional(), isActive: z2.boolean().optional() })).mutation(({ ctx, input }) => updateCategory(ctx.user.profileId, input.categoryId, input)),
    createProduct: adminProcedure.input(z2.object({ categoryId: z2.string().uuid().nullable().optional(), name: z2.string().trim().min(1).max(160), slug: z2.string().trim().min(1).max(160), description: z2.string().max(1e3).optional(), sku: z2.string().max(80).optional(), imageUrl: z2.string().url().max(500).optional(), priceCents: z2.number().int().min(0), compareAtPriceCents: z2.number().int().min(0).nullable().optional(), unit: z2.string().trim().min(1).max(20), minimumQuantity: z2.number().int().min(0).max(1e6).optional() })).mutation(({ ctx, input }) => createProduct(ctx.user.profileId, input)),
    updateProduct: adminProcedure.input(z2.object({ productId: z2.string().uuid(), categoryId: z2.string().uuid().nullable().optional(), name: z2.string().trim().min(1).max(160).optional(), slug: z2.string().trim().min(1).max(160).optional(), description: z2.string().max(1e3).nullable().optional(), sku: z2.string().max(80).nullable().optional(), imageUrl: z2.string().url().max(500).nullable().optional(), priceCents: z2.number().int().min(0).optional(), compareAtPriceCents: z2.number().int().min(0).nullable().optional(), unit: z2.string().trim().min(1).max(20).optional(), isActive: z2.boolean().optional() })).mutation(({ ctx, input }) => updateProduct(ctx.user.profileId, input.productId, input)),
    adjustInventory: adminProcedure.input(z2.object({ productId: z2.string().uuid(), quantityDelta: z2.number().int().min(-1e6).max(1e6).refine((value) => value !== 0, "O ajuste n\xE3o pode ser zero"), reason: z2.string().trim().min(3).max(300) })).mutation(({ ctx, input }) => adjustInventory(ctx.user.profileId, input)),
    expireReservations: adminProcedure.mutation(() => expireReservations()),
    setSetting: adminProcedure.input(z2.object({ key: z2.string().trim().min(1).max(120), value: z2.record(z2.string(), z2.unknown()), description: z2.string().max(500).optional() })).mutation(({ ctx, input }) => setMarketSetting(ctx.user.profileId, input)),
    transitionOrder: adminProcedure.input(z2.object({ orderId: z2.string().uuid(), status: z2.enum(["preparing", "ready_for_pickup", "cancelled"]), reason: z2.string().max(300).optional() })).mutation(({ ctx, input }) => transitionOrder(ctx.user.profileId, input)),
    updateProfile: adminProcedure.input(z2.object({ profileId: z2.string().uuid(), role: z2.enum(["customer", "employee", "admin"]).optional(), isActive: z2.boolean().optional() })).mutation(({ ctx, input }) => updateProfile(ctx.user.profileId, input.profileId, input))
  })
});

// server/_core/context.ts
async function createContext(opts) {
  let user = null;
  try {
    const authenticated = await sdk.authenticateRequest(opts.req);
    const profile = await ensureBusinessProfile(authenticated);
    user = {
      ...authenticated,
      profileId: profile.id,
      businessRole: profile.role,
      profile
    };
  } catch (error) {
    user = null;
  }
  return {
    req: opts.req,
    res: opts.res,
    user
  };
}

// server/_core/vite.ts
import express from "express";
import fs2 from "fs";
import { nanoid } from "nanoid";
import path2 from "path";
import { createServer as createViteServer } from "vite";

// vite.config.ts
import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
var PROJECT_ROOT = import.meta.dirname;
var LOG_DIR = path.join(PROJECT_ROOT, ".manus-logs");
var MAX_LOG_SIZE_BYTES = 1 * 1024 * 1024;
var TRIM_TARGET_BYTES = Math.floor(MAX_LOG_SIZE_BYTES * 0.6);
function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}
function trimLogFile(logPath, maxSize) {
  try {
    if (!fs.existsSync(logPath) || fs.statSync(logPath).size <= maxSize) {
      return;
    }
    const lines = fs.readFileSync(logPath, "utf-8").split("\n");
    const keptLines = [];
    let keptBytes = 0;
    const targetSize = TRIM_TARGET_BYTES;
    for (let i = lines.length - 1; i >= 0; i--) {
      const lineBytes = Buffer.byteLength(`${lines[i]}
`, "utf-8");
      if (keptBytes + lineBytes > targetSize) break;
      keptLines.unshift(lines[i]);
      keptBytes += lineBytes;
    }
    fs.writeFileSync(logPath, keptLines.join("\n"), "utf-8");
  } catch {
  }
}
function writeToLogFile(source, entries) {
  if (entries.length === 0) return;
  ensureLogDir();
  const logPath = path.join(LOG_DIR, `${source}.log`);
  const lines = entries.map((entry) => {
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    return `[${ts}] ${JSON.stringify(entry)}`;
  });
  fs.appendFileSync(logPath, `${lines.join("\n")}
`, "utf-8");
  trimLogFile(logPath, MAX_LOG_SIZE_BYTES);
}
function vitePluginManusDebugCollector() {
  return {
    name: "manus-debug-collector",
    transformIndexHtml(html) {
      if (process.env.NODE_ENV === "production") {
        return html;
      }
      return {
        html,
        tags: [
          {
            tag: "script",
            attrs: {
              src: "/__manus__/debug-collector.js"
            },
            injectTo: "head"
          }
        ]
      };
    },
    configureServer(server) {
      server.middlewares.use("/__manus__/logs", (req, res, next) => {
        if (req.method !== "POST") {
          return next();
        }
        const handlePayload = (payload) => {
          if (payload.consoleLogs?.length > 0) {
            writeToLogFile("browserConsole", payload.consoleLogs);
          }
          if (payload.networkRequests?.length > 0) {
            writeToLogFile("networkRequests", payload.networkRequests);
          }
          if (payload.sessionEvents?.length > 0) {
            writeToLogFile("sessionReplay", payload.sessionEvents);
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true }));
        };
        const reqBody = req.body;
        if (reqBody && typeof reqBody === "object") {
          try {
            handlePayload(reqBody);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
          return;
        }
        let body = "";
        req.on("data", (chunk) => {
          body += chunk.toString();
        });
        req.on("end", () => {
          try {
            const payload = JSON.parse(body);
            handlePayload(payload);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
        });
      });
    }
  };
}
function vitePluginPublicPlatformConfig() {
  return {
    name: "manus-public-platform-config",
    configureServer(server) {
      server.middlewares.use("/api/platform/config.js", (_req, res) => {
        res.setHeader("Content-Type", "application/javascript");
        res.setHeader("Cache-Control", "no-store");
        res.end(publicPlatformScript());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "api/platform/config.js", source: publicPlatformScript() });
    }
  };
}
var plugins = [vitePluginPublicPlatformConfig(), react(), tailwindcss(), jsxLocPlugin(), vitePluginManusDebugCollector()];
var vite_config_default = defineConfig({
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets")
    }
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true
  },
  server: {
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1"
    ],
    fs: {
      strict: true,
      // Setting deny replaces Vite's defaults, so they are repeated here first. Then dotfiles, and the
      // browser debug logs: they can hold request data of the people testing the Preview.
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.*", "**/.manus-logs/**"]
    }
  }
});

// server/_core/vite.ts
async function setupVite(app, server) {
  const serverOptions = {
    middlewareMode: true,
    // O Preview gerenciado é encaminhado por HTTPS e não expõe o socket
    // interno do Vite. Sem HMR, o navegador não injeta /@vite/client nem
    // tenta conectar em localhost:5173, eliminando o erro de WebSocket.
    hmr: false,
    allowedHosts: true
  };
  const vite = await createViteServer({
    ...vite_config_default,
    configFile: false,
    // Keep the file-serving limits of vite.config.ts; only the options above differ here.
    server: { ...vite_config_default.server, ...serverOptions },
    appType: "custom"
  });
  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    try {
      const clientTemplate = path2.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );
      let template = await fs2.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e);
      next(e);
    }
  });
}
function serveStatic(app) {
  const distPath = process.env.NODE_ENV === "development" ? path2.resolve(import.meta.dirname, "../..", "dist", "public") : path2.resolve(import.meta.dirname, "public");
  if (!fs2.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app.use(express.static(distPath));
  app.get("/404", (_req, res) => {
    res.status(404).sendFile(path2.resolve(distPath, "index.html"));
  });
  app.use("*", (_req, res) => {
    res.sendFile(path2.resolve(distPath, "index.html"));
  });
}

// server/_core/index.ts
function createApiApp() {
  const app = express2();
  app.use(express2.json({ limit: "50mb" }));
  app.use(express2.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  registerSupabaseAuthRoutes(app);
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));
  return app;
}
async function createApp() {
  const app = createApiApp();
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, createServer(app));
  } else if (process.env.VERCEL !== "1") {
    serveStatic(app);
  }
  return app;
}
async function startServer() {
  const app = await createApp();
  const server = createServer(app);
  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", (error) => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}
var apiApp = createApiApp();
var index_default = apiApp;
if (process.env.VERCEL !== "1") {
  startServer().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
export {
  createApiApp,
  createApp,
  index_default as default
};
