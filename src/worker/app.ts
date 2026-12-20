import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./env";
import { authRoutes } from "./auth/routes";
import { requireSession } from "./auth/session";

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use("*", secureHeaders());

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.route("/auth", authRoutes);

  // ここから下の /api はログイン必須
  const api = new Hono<AppEnv>();
  api.use("*", requireSession);
  api.get("/me", async (c) => {
    const account = await c.env.DB.prepare(
      "SELECT email, scope, updated_at FROM google_account WHERE id = 1",
    ).first<{ email: string; scope: string | null; updated_at: number }>();
    return c.json({
      email: c.get("userEmail"),
      google: account ? { connected: true, scope: account.scope } : { connected: false },
    });
  });
  app.route("/api", api);

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal_error" }, 500);
  });

  return app;
}
