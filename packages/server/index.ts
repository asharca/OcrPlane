import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { cors } from "hono/cors";
import { auth } from "./src/auth.ts";
import {
  adminSessionMiddleware,
  authMiddleware,
  sessionMiddleware,
} from "./src/middleware/index.ts";
import routes from "./src/routes/index.ts";
import { getSystemSettings } from "./src/settings.ts";

const PORT = Number(process.env.PORT) || 3001;
if (process.env.NODE_ENV === "production" && !process.env.CORS_ORIGIN?.trim()) {
  throw new Error("CORS_ORIGIN is required in production");
}
const allowedOrigins = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = new Hono();
app.use("*", cors({ origin: allowedOrigins, credentials: true }));

// Public routes (no auth required)
app.get("/api/health", (c) => c.json({ status: "ok" }));
app.all("/api/auth/*", (c) => {
  if (c.req.path === "/api/auth/admin" || c.req.path.startsWith("/api/auth/admin/")) {
    return c.json({ error: "Not found" }, 404);
  }
  if (
    c.req.method === "POST" &&
    c.req.path === "/api/auth/sign-up/email" &&
    !getSystemSettings().registration_enabled
  ) {
    return c.json({ error: "Registration is disabled" }, 403);
  }
  return auth.handler(c.req.raw);
});

// Apply auth middleware to protected routes BEFORE registering them
app.use("/upload", sessionMiddleware);
app.use("/api/parse", authMiddleware);
app.use("/api/parse/sync", authMiddleware);
app.use("/api/ocr-options", authMiddleware);
app.use("/tasks", authMiddleware);
app.use("/tasks/*", authMiddleware);
app.use("/files/*", authMiddleware);
app.use("/api/api-keys", sessionMiddleware);
app.use("/api/api-keys/*", sessionMiddleware);
app.use("/api/admin/*", adminSessionMiddleware);

// Protected API routes (auth middleware already applied above)
app.route("/", routes);

// Serve frontend static files in production
const webDistPath = process.env.WEB_DIST_PATH || "./packages/web/dist";
app.use("/*", serveStatic({ root: webDistPath }));
app.get("/*", serveStatic({ root: webDistPath, rewriteRequestPath: () => "/index.html" }));

if (import.meta.main) {
  console.log(`OcrPlane running at http://0.0.0.0:${PORT}`);
  console.log(`OCR provider configured: ${getSystemSettings().ocr_provider}`);

  Bun.serve({
    port: PORT,
    maxRequestBodySize: 1024 * 1024 * 1024,
    fetch: app.fetch,
  });
}

export { app };
