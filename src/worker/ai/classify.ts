import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { Env } from "../env";
import { anthropicClient, MODEL_CLASSIFY } from "./anthropic";

export interface Category {
  major: string;
  minor: string;
}

export interface VideoForClassification {
  id: string;
  title: string;
  channelTitle: string;
  description: string;
  tags: string[];
}

export interface Classification {
  videoId: string;
  major: string;
  minor: string;
  tags: string[];
}

/** 1 回の呼び出しで分類する本数。まとめるほど指示文の分だけ安くなる */
export const CLASSIFY_BATCH_SIZE = 25;
/** 1 回の定期実行で分類する上限（バッチ数）。初回の大量取り込みは数回に分けて進む */
export const CLASSIFY_MAX_BATCHES_PER_RUN = 8;
/** 分類には概要欄の冒頭だけで十分。長い概要欄（リンク集など）で費用が膨らむのを防ぐ */
const DESCRIPTION_CHARS = 1200;
const MAX_ATTEMPTS = 3;

export function categoryLabel(c: Category): string {
  return `${c.major} / ${c.minor}`;
}

export async function loadCategories(db: D1Database): Promise<Category[]> {
  const res = await db
    .prepare("SELECT major, minor FROM categories ORDER BY sort_order, major, minor")
    .all<Category>();
  return res.results;
}

const SYSTEM_PROMPT = `あなたは YouTube 動画を、決まったカテゴリ一覧のどれか 1 つに分類する係です。
入力は動画ごとのタイトル・チャンネル名・投稿者のタグ・概要欄の冒頭です。

ルール：
- category は必ず一覧の中から 1 つ選ぶ。一覧にない名前は作らない
- 判断に迷ったら、動画の主題（何を学べるか・何についての話か）で決める
- エンジニア系：プログラミング、クラウド、AI、設計、データ基盤、エンジニアのキャリアなど
- 陸上・ランニング系：駅伝、マラソン、トラック競技、選手のインタビュー、練習方法など
  - 「インタビュー（現役）」は今も競技を続けている選手、「インタビュー（OB・過去）」は引退した選手や過去の大会の振り返り
- どちらにも当てはまらない動画は「その他 / その他」
- tags は内容を表す短い日本語か英語のキーワードを 0〜5 個（例：Kubernetes、RAG、箱根駅伝、閾値走）。表記は一般的なものにそろえる
- 入力の各動画に対して、video_id をそのまま返す`;

function buildSchema(categories: Category[]) {
  const labels = categories.map(categoryLabel) as [string, ...string[]];
  return z.object({
    results: z.array(
      z.object({
        video_id: z.string(),
        category: z.enum(labels),
        tags: z.array(z.string()),
      }),
    ),
  });
}

/** Claude Haiku に動画のまとまりを渡して分類してもらう */
export async function classifyWithClaude(
  env: Env,
  videos: VideoForClassification[],
  categories: Category[],
): Promise<Classification[]> {
  if (videos.length === 0) return [];
  const client = anthropicClient(env);
  const schema = buildSchema(categories);
  const input = videos.map((v) => ({
    video_id: v.id,
    title: v.title,
    channel: v.channelTitle,
    tags: v.tags.slice(0, 15),
    description: v.description.slice(0, DESCRIPTION_CHARS),
  }));

  const response = await client.messages.parse({
    model: MODEL_CLASSIFY,
    max_tokens: 8000,
    output_config: { format: zodOutputFormat(schema), effort: "low" },
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `カテゴリ一覧：\n${categories.map((c) => `- ${categoryLabel(c)}`).join("\n")}\n\n動画（JSON）：\n${JSON.stringify(input)}`,
      },
    ],
  });

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    console.warn("classification returned no result", response.stop_reason);
    return [];
  }
  const byLabel = new Map(categories.map((c) => [categoryLabel(c), c]));
  const known = new Set(videos.map((v) => v.id));
  const out: Classification[] = [];
  for (const r of response.parsed_output.results) {
    const cat = byLabel.get(r.category);
    if (!cat || !known.has(r.video_id)) continue;
    out.push({
      videoId: r.video_id,
      major: cat.major,
      minor: cat.minor,
      tags: [...new Set(r.tags.map((t) => t.trim()).filter(Boolean))].slice(0, 5),
    });
  }
  return out;
}

export type Classifier = typeof classifyWithClaude;

export interface ClassifyRunResult {
  byChannel: number;
  byAi: number;
  remaining: number;
  error?: string;
}

/**
 * まだカテゴリのない動画を分類する。
 * 1. 「このチャンネルはいつもこの分類」と決まっているものはそのまま当てはめる（AI を使わない）
 * 2. 残りを Claude Haiku でまとめて分類する
 */
export async function classifyPending(
  env: Env,
  opts: { maxBatches?: number; classifier?: Classifier; nowMs?: number } = {},
): Promise<ClassifyRunResult> {
  const now = opts.nowMs ?? Date.now();
  const classifier = opts.classifier ?? classifyWithClaude;
  const result: ClassifyRunResult = { byChannel: 0, byAi: 0, remaining: 0 };

  const channelRes = await env.DB.prepare(
    `UPDATE videos SET
       category_major = (SELECT major FROM channel_categories cc WHERE cc.channel_id = videos.channel_id),
       category_minor = (SELECT minor FROM channel_categories cc WHERE cc.channel_id = videos.channel_id),
       category_source = 'channel', categorized_at = ?1, updated_at = ?1
     WHERE category_major IS NULL AND metadata_fetched_at IS NOT NULL
       AND channel_id IN (SELECT channel_id FROM channel_categories)`,
  )
    .bind(now)
    .run();
  result.byChannel = channelRes.meta.changes ?? 0;

  if (!env.ANTHROPIC_API_KEY) {
    result.remaining = await countPending(env.DB);
    result.error = "ANTHROPIC_API_KEY is not set";
    return result;
  }

  const categories = await loadCategories(env.DB);
  const maxBatches = opts.maxBatches ?? CLASSIFY_MAX_BATCHES_PER_RUN;
  try {
    for (let i = 0; i < maxBatches; i++) {
      const batch = await pendingVideos(env.DB, CLASSIFY_BATCH_SIZE);
      if (batch.length === 0) break;
      const classified = await classifier(env, batch, categories);
      const done = new Set(classified.map((c) => c.videoId));
      const stmts = classified.map((c) =>
        env.DB.prepare(
          `UPDATE videos SET category_major = ?2, category_minor = ?3, category_source = 'ai',
             ai_tags = ?4, categorized_at = ?5, updated_at = ?5
           WHERE id = ?1 AND category_major IS NULL`,
        ).bind(c.videoId, c.major, c.minor, JSON.stringify(c.tags), now),
      );
      // 返ってこなかった動画は試行回数だけ増やし、何度も失敗するものは後回しにする
      for (const v of batch) {
        if (!done.has(v.id)) {
          stmts.push(
            env.DB.prepare("UPDATE videos SET categorize_attempts = categorize_attempts + 1 WHERE id = ?1").bind(v.id),
          );
        }
      }
      if (stmts.length) await env.DB.batch(stmts);
      result.byAi += classified.length;
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    console.error("classification failed", err);
  }
  result.remaining = await countPending(env.DB);
  return result;
}

async function pendingVideos(db: D1Database, limit: number): Promise<VideoForClassification[]> {
  const res = await db
    .prepare(
      `SELECT id, title, channel_title, description, tags FROM videos
       WHERE category_major IS NULL AND metadata_fetched_at IS NOT NULL AND title IS NOT NULL
         AND categorize_attempts < ?2
       ORDER BY categorize_attempts, created_at DESC LIMIT ?1`,
    )
    .bind(limit, MAX_ATTEMPTS)
    .all<{ id: string; title: string; channel_title: string | null; description: string | null; tags: string | null }>();
  return res.results.map((r) => ({
    id: r.id,
    title: r.title,
    channelTitle: r.channel_title ?? "",
    description: r.description ?? "",
    tags: r.tags ? (JSON.parse(r.tags) as string[]) : [],
  }));
}

async function countPending(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM videos
       WHERE category_major IS NULL AND metadata_fetched_at IS NOT NULL AND title IS NOT NULL AND categorize_attempts < ?1`,
    )
    .bind(MAX_ATTEMPTS)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * 手で分類を直す。applyToChannel なら「このチャンネルはいつもこの分類」として覚え、
 * 同じチャンネルのまだ AI が決めただけの動画にも当てはめる。
 */
export async function setCategoryManually(
  db: D1Database,
  videoId: string,
  cat: Category,
  applyToChannel: boolean,
  nowMs = Date.now(),
): Promise<{ updated: boolean; channelUpdated: number }> {
  const exists = await db
    .prepare("SELECT 1 AS ok FROM categories WHERE major = ?1 AND minor = ?2")
    .bind(cat.major, cat.minor)
    .first();
  if (!exists) throw new Error("unknown_category");
  const video = await db.prepare("SELECT channel_id FROM videos WHERE id = ?1").bind(videoId).first<{ channel_id: string | null }>();
  if (!video) return { updated: false, channelUpdated: 0 };

  await db
    .prepare(
      `UPDATE videos SET category_major = ?2, category_minor = ?3, category_source = 'manual',
         categorized_at = ?4, updated_at = ?4 WHERE id = ?1`,
    )
    .bind(videoId, cat.major, cat.minor, nowMs)
    .run();

  let channelUpdated = 0;
  if (applyToChannel && video.channel_id) {
    const [, res] = await db.batch([
      db
        .prepare(
          `INSERT INTO channel_categories (channel_id, major, minor, updated_at) VALUES (?1, ?2, ?3, ?4)
           ON CONFLICT (channel_id) DO UPDATE SET major = excluded.major, minor = excluded.minor, updated_at = excluded.updated_at`,
        )
        .bind(video.channel_id, cat.major, cat.minor, nowMs),
      db
        .prepare(
          `UPDATE videos SET category_major = ?2, category_minor = ?3, category_source = 'channel',
             categorized_at = ?4, updated_at = ?4
           WHERE channel_id = ?1 AND id != ?5 AND (category_source IS NULL OR category_source IN ('ai', 'channel'))`,
        )
        .bind(video.channel_id, cat.major, cat.minor, nowMs, videoId),
    ]);
    channelUpdated = res?.meta.changes ?? 0;
  }
  return { updated: true, channelUpdated };
}
