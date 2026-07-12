import { z } from "@hono/zod-openapi";
import { auth } from "../auth.ts";
import db from "../db.ts";

const emailSchema = z
  .string()
  .trim()
  .email()
  .transform((email) => email.toLowerCase());

export interface AdminPromotionResult {
  email: string;
  alreadyAdmin: boolean;
}

export async function promoteUserToAdmin(rawEmail: string): Promise<AdminPromotionResult> {
  const email = emailSchema.parse(rawEmail);
  const existing = db
    .prepare("SELECT id, email, role FROM user WHERE lower(email) = lower(?) LIMIT 1")
    .get(email) as { id: string; email: string; role: string | null } | undefined;

  if (!existing) {
    throw new Error(`User not found: ${email}`);
  }

  const roles = (existing.role || "user").split(",").map((role) => role.trim());
  if (roles.includes("admin")) {
    return { email: existing.email, alreadyAdmin: true };
  }

  const context = await auth.$context;
  const updated = await context.internalAdapter.updateUser(existing.id, { role: "admin" });
  if (!updated) {
    throw new Error(`Failed to promote user: ${existing.email}`);
  }

  return { email: existing.email, alreadyAdmin: false };
}

async function main() {
  const args = Bun.argv.slice(2);
  if (args[0] === "--") args.shift();
  const rawEmail = args[0] || process.env.ADMIN_EMAIL;

  if (!rawEmail) {
    console.error("Usage: bun run admin:promote -- <email>");
    console.error("ADMIN_EMAIL may be used as a fallback.");
    process.exit(1);
  }

  try {
    const result = await promoteUserToAdmin(rawEmail);
    if (result.alreadyAdmin) {
      console.log(`User is already an administrator: ${result.email}`);
    } else {
      console.log(`Administrator role granted: ${result.email}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Failed to promote user");
    process.exit(1);
  }
}

if (import.meta.main) await main();
