import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";
import { ensureBusinessProfile, type BusinessProfile, type BusinessRole } from "../supabase";

export type BusinessUser = User & {
  profileId: string;
  businessRole: BusinessRole;
  profile: BusinessProfile;
};

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: BusinessUser | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: BusinessUser | null = null;

  try {
    const authenticated = await sdk.authenticateRequest(opts.req);
    const profile = await ensureBusinessProfile(authenticated);
    user = {
      ...authenticated,
      profileId: profile.id,
      businessRole: profile.role,
      profile,
    };
  } catch (error) {
    // Authentication is optional for public procedures.
    user = null;
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}
