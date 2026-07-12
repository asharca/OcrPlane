import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { validateApiKey } from "../apikey.ts";
import { auth, isAdminUser, isBannedUser } from "../auth.ts";

async function resolveCredential(c: Context): Promise<"authenticated" | "banned" | "none"> {
  try {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (session) {
      if (isBannedUser(session.user)) return "banned";
      c.set("user", session.user);
      c.set("session", session.session);
      c.set("credential", "session");
      c.set("apiKeyId", undefined);
      return "authenticated";
    }
  } catch {
    // A failed cookie lookup can still fall back to an API key.
  }

  const authHeader = c.req.header("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const apiKey = authHeader.slice(7).trim();
    const principal = apiKey ? validateApiKey(apiKey) : null;
    if (principal) {
      c.set("user", principal.user);
      c.set("session", undefined);
      c.set("credential", "apiKey");
      c.set("apiKeyId", principal.keyId);
      return "authenticated";
    }
  }

  return "none";
}

export const authMiddleware = createMiddleware(async (c, next) => {
  const result = await resolveCredential(c);
  if (result === "banned") return c.json({ error: "Forbidden" }, 403);
  if (result === "authenticated") return next();
  return c.json({ error: "Unauthorized" }, 401);
});

export const sessionMiddleware = createMiddleware(async (c, next) => {
  const result = await resolveCredential(c);
  if (result === "banned") return c.json({ error: "Forbidden" }, 403);
  if (result === "none") return c.json({ error: "Unauthorized" }, 401);
  if (c.get("credential") !== "session") return c.json({ error: "Session required" }, 403);
  return next();
});

export const adminSessionMiddleware = createMiddleware(async (c, next) => {
  const result = await resolveCredential(c);
  if (result === "banned") return c.json({ error: "Forbidden" }, 403);
  if (result === "none") return c.json({ error: "Unauthorized" }, 401);
  if (c.get("credential") !== "session" || !isAdminUser(c.get("user"))) {
    return c.json({ error: "Administrator access required" }, 403);
  }
  return next();
});

export function isAdminSession(c: Context): boolean {
  return c.get("credential") === "session" && isAdminUser(c.get("user"));
}
