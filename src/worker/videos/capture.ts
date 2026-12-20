import type { Env } from "../env";
import { getGoogleAccessToken } from "../auth/google";
import { YouTubeClient } from "../youtube/client";
import { findVideoId } from "../youtube/url";
import { hasRecentEvent, recordEvents, saveMetadata } from "./repo";

/** 同じ動画を短い間に 2 回送っても 1 件として扱う */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

export type CaptureResult =
  | { ok: true; videoId: string; title: string | null; duplicate: boolean }
  | { ok: false; error: "not_youtube_url" };

/** 共有メニューや URL 貼り付けで「聞いた」を記録する */
export async function captureVideo(env: Env, input: string, nowMs = Date.now()): Promise<CaptureResult> {
  const videoId = findVideoId(input);
  if (!videoId) return { ok: false, error: "not_youtube_url" };

  const duplicate = await hasRecentEvent(env.DB, videoId, "capture", nowMs - DUPLICATE_WINDOW_MS);
  if (!duplicate) {
    await recordEvents(env.DB, [{ videoId, source: "capture", occurredAt: nowMs }], nowMs);
  }

  let title = await currentTitle(env.DB, videoId);
  if (!title) {
    // その場でタイトルなどを取る。失敗しても次の定期同期で取り直すので記録は成功扱い
    try {
      const yt = new YouTubeClient(await getGoogleAccessToken(env, nowMs));
      const metas = await yt.videos([videoId]);
      await saveMetadata(env.DB, [videoId], metas, nowMs);
      title = metas[0]?.title ?? null;
    } catch (err) {
      console.warn("metadata fetch on capture failed", err);
    }
  }
  return { ok: true, videoId, title, duplicate };
}

async function currentTitle(db: D1Database, videoId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT title FROM videos WHERE id = ?1 AND metadata_fetched_at IS NOT NULL")
    .bind(videoId)
    .first<{ title: string | null }>();
  return row?.title ?? null;
}

/** リクエスト本文から URL かテキストを取り出す（JSON・フォーム・プレーンテキストのどれでも受ける） */
export async function readCaptureInput(req: Request): Promise<string> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const value = body.url ?? body.text ?? body.input;
    if (Array.isArray(value)) return value.map(String).join("\n");
    return typeof value === "string" ? value : "";
  }
  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    const form = await req.formData();
    const value = form.get("url") ?? form.get("text");
    return typeof value === "string" ? value : "";
  }
  return (await req.text()).slice(0, 10_000);
}
