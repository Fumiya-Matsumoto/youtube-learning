import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "./env";
import { authRoutes } from "./auth/routes";
import { requireSession } from "./auth/session";
import { timingSafeEqual } from "./lib/crypto";
import { captureVideo, readCaptureInput } from "./videos/capture";
import {
  learningStats,
  markArticleRead,
  PROGRESS_COLUMNS,
  type ProgressRow,
  setFavorite,
  setWatched,
  toProgress,
  videoQuizStats,
} from "./learning/progress";
import { getSyncState, listRecentVideos } from "./videos/repo";
import { SYNC_STATE_KEY, type SyncResult } from "./sync/youtube";
import { classifyPending, setCategoryManually } from "./ai/classify";
import { runScheduledJobs } from "./jobs";
import { summarizePending, summarizeVideo } from "./ai/summarize";
import { answerCard, gradeAnswer, masteryByCategory, todaysReview } from "./review/review";
import { dismissNextVideo, listNextVideos } from "./videos/next";
import { cardsForVideo, conceptInsights, homeData, runQueue } from "./learning/insights";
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
      filter: (["favorite", "todo", "done"] as const).find((f) => f === c.req.query("filter")),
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

  api.get("/videos/:id", async (c) => {
    const id = c.req.param("id");
    const video = await c.env.DB.prepare(
      `SELECT id, title, channel_title, description, duration_seconds, category_major, category_minor,
              summary_status, summary_error, ai_tags, ${PROGRESS_COLUMNS} FROM videos v WHERE id = ?1`,
    )
      .bind(id)
      .first<Record<string, unknown> & ProgressRow>();
    if (!video) return c.json({ error: "not_found" }, 404);
    const [summary, concepts, events, next, quiz] = await Promise.all([
      c.env.DB.prepare("SELECT short, chapters, next_to_learn, article, created_at FROM summaries WHERE video_id = ?1")
        .bind(id)
        .first<{ short: string; chapters: string; next_to_learn: string; article: string | null; created_at: number }>(),
      conceptInsights(c.env.DB, id),
      c.env.DB.prepare("SELECT source, occurred_at FROM video_events WHERE video_id = ?1 ORDER BY occurred_at DESC LIMIT 20")
        .bind(id)
        .all<{ source: string; occurred_at: number }>(),
      c.env.DB.prepare(
        `SELECT video_id, title, channel_title, duration_seconds FROM next_videos
         WHERE source_video_id = ?1 AND dismissed = 0 ORDER BY position`,
      )
        .bind(id)
        .all(),
      videoQuizStats(c.env.DB, id),
    ]);
    const { watched, favorite_at, article_read_at, has_takeout, cards, answered, mastered, ...videoFields } = video;
    return c.json({
      video: { ...videoFields, ai_tags: video.ai_tags ? JSON.parse(String(video.ai_tags)) : [] },
      progress: toProgress({ watched, favorite_at, article_read_at, has_takeout, cards, answered, mastered }),
      quiz,
      summary: summary
        ? {
            short: JSON.parse(summary.short),
            chapters: JSON.parse(summary.chapters),
            nextToLearn: JSON.parse(summary.next_to_learn),
            article: summary.article ? JSON.parse(summary.article) : null,
            createdAt: summary.created_at,
          }
        : null,
      concepts,
      events: events.results,
      sources: [...new Set(events.results.map((e) => e.source))],
      lastSeenAt: events.results[0]?.occurred_at ?? null,
      nextVideos: next.results,
    });
  });

  api.post("/videos/:id/watched", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { on?: unknown };
    const ok = await setWatched(c.env.DB, c.req.param("id"), body.on !== false);
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  api.post("/videos/:id/favorite", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { on?: unknown };
    const ok = await setFavorite(c.env.DB, c.req.param("id"), body.on !== false);
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  api.post("/videos/:id/read", async (c) => {
    const ok = await markArticleRead(c.env.DB, c.req.param("id"));
    return ok ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  api.get("/stats", async (c) => c.json(await learningStats(c.env.DB)));

  api.get("/videos/:id/cards", async (c) => c.json({ cards: await cardsForVideo(c.env.DB, c.req.param("id")) }));

  api.get("/home", async (c) => {
    const review = await todaysReview(c.env.DB);
    return c.json(await homeData(c.env.DB, review));
  });

  api.get("/queue", async (c) => c.json({ videos: await runQueue(c.env.DB) }));

  api.post("/videos/:id/summarize", async (c) => {
    if (!c.env.ANTHROPIC_API_KEY || !c.env.GEMINI_API_KEY) {
      return c.json({ ok: false, error: "ANTHROPIC_API_KEY or GEMINI_API_KEY is not set" }, 503);
    }
    const r = await summarizeVideo(c.env, c.req.param("id"));
    if (!r.ok && r.error === "not_found") return c.json(r, 404);
    return c.json(r, r.ok ? 200 : 502);
  });

  api.post("/summarize", async (c) => c.json(await summarizePending(c.env)));

  api.get("/review/today", async (c) => c.json(await todaysReview(c.env.DB)));

  api.post("/review/:cardId/answer", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      rating?: unknown;
      answerText?: unknown;
      grade?: unknown;
      gradeComment?: unknown;
    };
    const rating = Number(body.rating);
    if (![1, 2, 3, 4].includes(rating)) return c.json({ error: "invalid_rating" }, 400);
    const r = await answerCard(c.env.DB, Number(c.req.param("cardId")), rating, {
      answerText: typeof body.answerText === "string" ? body.answerText.slice(0, 2000) : undefined,
      grade: typeof body.grade === "string" ? body.grade.slice(0, 10) : undefined,
      gradeComment: typeof body.gradeComment === "string" ? body.gradeComment.slice(0, 500) : undefined,
    });
    if (!r) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true, due: r.due, correct: r.correct === 1 });
  });

  api.post("/review/:cardId/grade", async (c) => {
    if (!c.env.ANTHROPIC_API_KEY) return c.json({ error: "ANTHROPIC_API_KEY is not set" }, 503);
    const body = (await c.req.json().catch(() => ({}))) as { answer?: unknown };
    const answer = typeof body.answer === "string" ? body.answer.trim() : "";
    if (!answer) return c.json({ error: "empty_answer" }, 400);
    const card = await c.env.DB.prepare("SELECT question, answer, explanation FROM quiz_cards WHERE id = ?1")
      .bind(Number(c.req.param("cardId")))
      .first<{ question: string; answer: string; explanation: string }>();
    if (!card) return c.json({ error: "not_found" }, 404);
    return c.json(await gradeAnswer(c.env, card, answer));
  });

  api.get("/mastery", async (c) => c.json({ categories: await masteryByCategory(c.env.DB) }));

  api.get("/next", async (c) => {
    return c.json({ videos: await listNextVideos(c.env.DB, clampInt(c.req.query("limit"), 1, 50, 20)) });
  });

  api.post("/next/:videoId/dismiss", async (c) => {
    await dismissNextVideo(c.env.DB, c.req.param("videoId"));
    return c.json({ ok: true });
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
