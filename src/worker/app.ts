import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./env";
import { authRoutes } from "./auth/routes";
import { requireSession } from "./auth/session";
import { timingSafeEqual } from "./lib/crypto";
import { captureVideo, readCaptureInput } from "./videos/capture";
import { getSyncState, listRecentVideos } from "./videos/repo";
import { SYNC_STATE_KEY, syncYouTube, type SyncResult } from "./sync/youtube";

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use("*", secureHeaders());

  app.get("/api/health", (c) => c.json({ ok: true }));

  // iPhone のショートカットから呼ぶ記録用の口。Cookie ではなく合言葉（Bearer）で守る
  app.post("/api/capture", async (c) => {
    const expected = c.env.CAPTURE_TOKEN;
    if (!expected) return c.json({ ok: false, error: "capture_token_not_configured" }, 503);
    const header = c.req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token || !timingSafeEqual(token, expected)) return c.json({ ok: false, error: "unauthorized" }, 401);

    const result = await captureVideo(c.env, await readCaptureInput(c.req.raw));
    if (!result.ok) return c.json(result, 400);
    return c.json({ ...result, message: captureMessage(result.title, result.duplicate) });
  });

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

  api.get("/videos", async (c) => {
    const limit = clampInt(c.req.query("limit"), 1, 100, 30);
    const before = c.req.query("before") ? Number(c.req.query("before")) : undefined;
    const videos = await listRecentVideos(c.env.DB, {
      limit,
      before: Number.isFinite(before) ? before : undefined,
      major: c.req.query("major") || undefined,
      minor: c.req.query("minor") || undefined,
    });
    return c.json({ videos });
  });

  api.post("/videos/capture", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { url?: unknown };
    const result = await captureVideo(c.env, typeof body.url === "string" ? body.url : "");
    if (!result.ok) return c.json(result, 400);
    return c.json(result);
  });

  api.get("/sync", async (c) => {
    return c.json({ youtube: await getSyncState<SyncResult>(c.env.DB, SYNC_STATE_KEY) });
  });

  api.post("/sync", async (c) => {
    return c.json({ youtube: await syncYouTube(c.env) });
  });

  app.route("/api", api);

  app.notFound((c) => c.json({ error: "not_found" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal_error" }, 500);
  });

  return app;
}

function captureMessage(title: string | null, duplicate: boolean): string {
  const name = title ? `「${title}」` : "動画";
  return duplicate ? `${name}はさっき記録済みです` : `${name}を記録しました`;
}

function clampInt(raw: string | undefined, min: number, max: number, fallback: number): number {
  const n = raw ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
