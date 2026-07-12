import { describe, expect, it } from "bun:test";
import { auth } from "../auth.ts";
import db from "../db.ts";
import { promoteUserToAdmin } from "./promote-admin.ts";

describe("promoteUserToAdmin", () => {
  it("promotes an existing user and is idempotent", async () => {
    const email = `promote-${crypto.randomUUID()}@example.com`;
    await auth.api.createUser({
      body: {
        email,
        password: "password123",
        name: "Promotion Test",
        role: "user",
      },
    });

    const promoted = await promoteUserToAdmin(email.toUpperCase());
    expect(promoted).toEqual({ email, alreadyAdmin: false });
    const user = db.prepare("SELECT role FROM user WHERE email = ?").get(email) as { role: string };
    expect(user.role).toBe("admin");

    const repeated = await promoteUserToAdmin(email);
    expect(repeated).toEqual({ email, alreadyAdmin: true });
  });

  it("rejects an unknown user", async () => {
    const email = `missing-${crypto.randomUUID()}@example.com`;
    await expect(promoteUserToAdmin(email)).rejects.toThrow(`User not found: ${email}`);
  });

  it("rejects an invalid email", async () => {
    await expect(promoteUserToAdmin("not-an-email")).rejects.toThrow();
  });
});
