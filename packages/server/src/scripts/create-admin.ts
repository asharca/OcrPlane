import { z } from "@hono/zod-openapi";
import { auth } from "../auth.ts";
import db from "../db.ts";

const args = Bun.argv.slice(2);
if (args[0] === "--") args.shift();

const rawEmail = args[0] || process.env.ADMIN_EMAIL;
const rawPassword = args[1] || process.env.ADMIN_PASSWORD;
const rawName = args[2] || process.env.ADMIN_NAME;

if (!rawEmail || !rawPassword) {
  console.error("Usage: bun run admin:create -- <email> <password> [name]");
  console.error("ADMIN_EMAIL, ADMIN_PASSWORD and optional ADMIN_NAME may be used as fallbacks.");
  process.exit(1);
}

const email = z.string().trim().email().parse(rawEmail).toLowerCase();
const password = z.string().min(8).max(128).parse(rawPassword);
const name = rawName?.trim() || "Administrator";

const existing = db
  .prepare("SELECT id, email, role FROM user WHERE lower(email) = lower(?) LIMIT 1")
  .get(email) as { id: string; email: string; role: string | null } | undefined;

if (existing) {
  const roles = (existing.role || "user").split(",").map((role) => role.trim());
  if (roles.includes("admin")) {
    console.log(`Administrator already exists: ${existing.email}`);
    process.exit(0);
  }
  throw new Error(
    `User ${existing.email} already exists without the admin role. Run: bun run admin:promote -- ${existing.email}`,
  );
}

await auth.api.createUser({
  body: {
    email,
    password,
    name,
    role: "admin",
  },
});

console.log(`Administrator created: ${email}`);
