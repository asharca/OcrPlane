import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";
import db from "./db.ts";

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

const secret = process.env.BETTER_AUTH_SECRET;
if (process.env.NODE_ENV === "production" && !secret) {
  throw new Error("BETTER_AUTH_SECRET is required in production");
}

const trustedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export const auth = betterAuth({
  database: db,
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
  },
  advanced: {
    cookiePrefix: "better-auth",
  },
  plugins: [admin({ defaultRole: "user", adminRoles: ["admin"] })],
  trustedOrigins,
  secret: secret || "test-secret-change-me-in-production",
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:5173",
});

// Initialize context and run migrations
const ctx = await auth.$context;
await ctx.runMigrations();

export type AuthUser = typeof auth.$Infer.Session.user;
export type AuthSession = typeof auth.$Infer.Session.session;

export function isAdminUser(user: AuthUser): boolean {
  const role = "role" in user && typeof user.role === "string" ? user.role : "user";
  return role.split(",").some((value) => value.trim() === "admin");
}

export function isBannedUser(user: AuthUser): boolean {
  return "banned" in user && user.banned === true;
}
