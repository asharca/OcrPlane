import type { AuthSession, AuthUser } from "../auth.ts";

export type CredentialType = "session" | "apiKey";

declare module "hono" {
  interface ContextVariableMap {
    user: AuthUser;
    session: AuthSession | undefined;
    credential: CredentialType;
    apiKeyId: string | undefined;
  }
}

export {
  adminSessionMiddleware,
  authMiddleware,
  isAdminSession,
  sessionMiddleware,
} from "./auth.ts";
