import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./env";
import { authRoutes } from "./auth/routes";
import { requireSession } from "./auth/session";
import { timingSafeEqual } from "./lib/crypto";
import { captureVideo, readCaptureInput } from "./videos/capture";
import { getSyncState, listRecentVideos } from "./videos/repo";
import { SYNC_STATE_KEY, type SyncResult } from "./sync/youtube";
import { classifyPending, setCategoryManually } from "./ai/classify";
import { runScheduledJobs } from "./jobs";
import { importTakeoutChunk, TAKEOUT_STATE_KEY, TakeoutValidationError, type TakeoutImportState } from "./videos/takeout";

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
    const result = await runScheduledJobs(c.env);
    return c.json(result);
  });

  api.get("/categories", async (c) => {
    const res = await c.env.DB.prepare(
      `SELECT c.major, c.minor, c.sort_order, COUNT(v.id) AS count
       FROM categories c LEFT JOIN videos v ON v.category_major = c.major AND v.category_minor = c.minor
       GROUP BY c.major, c.minor ORDER BY c.sort_order, c.major, c.minor`,
    ).all<{ major: string; minor: string; sort_order: number; count: number }>();
    const pending = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM videos WHERE category_major IS NULL AND metadata_fetched_at IS NOT NULL",
    ).first<{ n: number }>();
    return c.json({ categories: res.results, uncategorized: pending?.n ?? 0 });
  });

  api.post("/categories", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { major?: unknown; minor?: unknown };
    const major = typeof body.major === "string" ? body.major.trim() : "";
    const minor = typeof body.minor === "string" ? body.minor.trim() : "";
    if (!major || !minor || major.length > 40 || minor.length > 40) {
      return c.json({ error: "invalid_category" }, 400);
    }
    const max = await c.env.DB.prepare("SELECT MAX(sort_order) AS m FROM categories WHERE major = ?1")
      .bind(major)
      .first<{ m: number | null }>();
    await c.env.DB.prepare(
      "INSERT INTO categories (major, minor, sort_order) VALUES (?1, ?2, ?3) ON CONFLICT DO NOTHING",
    )
      .bind(major, minor, (max?.m ?? 800) + 1)
      .run();
    return c.json({ ok: true });
  });

  api.patch("/videos/:id/category", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      major?: unknown;
      minor?: unknown;
      applyToChannel?: unknown;
    };
    if (typeof body.major !== "string" || typeof body.minor !== "string") {
      return c.json({ error: "invalid_category" }, 400);
    }
    try {
      const r = await setCategoryManually(
        c.env.DB,
        c.req.param("id"),
        { major: body.major, minor: body.minor },
        body.applyToChannel !== false,
      );
      if (!r.updated) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true, channelUpdated: r.channelUpdated });
    } catch (err) {
      if (err instanceof Error && err.message === "unknown_category") return c.json({ error: "unknown_category" }, 400);
      throw err;
    }
  });

  api.get("/takeout", async (c) => {
    return c.json({ last: await getSyncState<TakeoutImportState>(c.env.DB, TAKEOUT_STATE_KEY) });
  });

  api.post("/takeout/import", async (c) => {
    const body = await c.req.json().catch(() => null);
    try {
      return c.json(await importTakeoutChunk(c.env, body));
    } catch (err) {
      if (err instanceof TakeoutValidationError) return c.json({ error: "invalid_entries", detail: err.message }, 400);
      throw err;
    }
  });

  api.post("/classify", async (c) => {
    return c.json(await classifyPending(c.env));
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
