import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

// テストごとにデータを空にする（カテゴリなどの初期データは残す）
const DATA_TABLES = [
  "review_logs",
  "quiz_cards",
  "concept_videos",
  "concepts",
  "summaries",
  "transcripts",
  "next_videos",
  "video_events", "videos", "channel_categories", "sync_state", "sessions", "google_account"];

beforeEach(async () => {
  await env.DB.batch(DATA_TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
