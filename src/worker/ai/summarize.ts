import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { createEmptyCard } from "ts-fsrs";
import type { Env } from "../env";
import { anthropicClient, MODEL_SUMMARY } from "./anthropic";
import { transcribeWithGemini } from "./gemini";
import { nextReviewDayStart } from "../review/schedule";

export const DEFAULT_SUMMARY_MONTHLY_LIMIT = 60;
/** 1 回の定期実行で要約する本数（Gemini の待ち時間と無料枠を考えて少なめ） */
export const SUMMARIES_PER_RUN = 3;
/** 長すぎる動画は自動では要約しない（手動ボタンなら可） */
const MAX_AUTO_DURATION_SECONDS = 2 * 60 * 60;
/** 自動要約の対象：この期間内に高評価・ラン用・記録した動画 */
const RECENT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 2;

const QuizSchema = z.object({
  kind: z.enum(["choice", "short", "why"]),
  question: z.string(),
  choices: z.array(z.string()).nullable(),
  answer: z.string(),
  explanation: z.string(),
  evidence_seconds: z.number().int().nullable(),
});

const SectionSchema = z.object({
  start_seconds: z.number().int(),
  heading: z.string(),
  body: z.string(),
  points: z.array(z.string()),
  callout: z
    .object({
      kind: z.enum(["tip", "example", "warning", "quote"]),
      text: z.string(),
    })
    .nullable(),
  table: z
    .object({
      headers: z.array(z.string()),
      rows: z.array(z.array(z.string())),
    })
    .nullable(),
});

export const SummarySchema = z.object({
  headline: z.string(),
  lede: z.string(),
  summary_short: z.array(z.string()),
  sections: z.array(SectionSchema),
  glossary: z.array(z.object({ term: z.string(), meaning: z.string() })),
  takeaways: z.array(z.string()),
  concepts: z.array(
    z.object({
      name: z.string(),
      explanation: z.string(),
      quiz: z.array(QuizSchema),
    }),
  ),
  next_to_learn: z.array(z.string()),
});
export type SummaryOutput = z.infer<typeof SummarySchema>;

const SYSTEM_PROMPT = `あなたは技術メディアの編集者です。ランニング中に聞いた技術系 YouTube 動画の文字起こしから、動画を見返さなくても 3 分で中身を思い出せる「要約記事」と、定着を確かめるクイズを作ります。読者は動画を一度聞いたエンジニア本人です。

記事（本文の合計は 1,200〜1,800 字。日本語で 3 分ほどで読める長さ）：
- headline：記事の見出し。動画が答える問いや結論が分かる 30 字以内。動画タイトルの言い換えにしない
- lede：リード文 2〜3 文。何の話で、結論は何か
- summary_short：要点を 3 行（各 60 字程度まで）。リードと同じ文にしない
- sections：話の流れに沿った節を 3〜6 個。動画を見ていない人にも通じる文章にする
  - start_seconds：その話が始まる秒（文字起こしの [mm:ss] から計算）
  - heading：節の見出し（20 字以内）
  - body：本文 120〜280 字。理由や仕組みまで書く。いちばん大事な語句を 1〜2 か所だけ **語句** で囲む
  - points：覚えておきたい要点 0〜3 個（短く）
  - callout：補足が効く所だけ。tip（コツ）、example（具体例）、warning（落とし穴）、quote（印象的な発言をほぼそのまま）。なければ null
  - table：比較や手順が表で分かりやすい所だけ。headers と rows（各行は headers と同じ数）。なければ null。記事全体で 1〜2 個まで
- glossary：記事に出てくる、読み返すときにつまずきそうな用語 0〜5 個。meaning は 1 文
- takeaways：明日の仕事で使えること・試せることを 1〜3 個。動画で言っていないことは書かない
- next_to_learn：この動画の前提知識や、次に学ぶとよいことを 0〜5 個（短い名詞句）

概念とクイズ：
- concepts：この動画で学べる具体的な概念を 2〜6 個（例：「Kubernetes の HPA」「RAG のリランキング」）。一般的な呼び名にそろえる
- 各概念に 1〜3 問。kind は choice（四択、choices に 4 つ、answer は正解の選択肢の文そのもの）、short（一問一答）、why（理由を説明させる記述式）を混ぜる。choice 以外は choices を null にする
- 問題は文字起こしに書いてあることだけで答えられるものにする。動画にない知識は問わない
- explanation は正解の理由を 1〜2 文。evidence_seconds は根拠になる箇所の開始秒（分からなければ null）

文章はすべて日本語で書く（固有名詞や技術用語は元の表記でよい）。文字起こしにないことは書かない。`;

/** 日本語の記事を 1 分 500 字で読むとして、読む時間（分）を見積もる */
export function readingMinutes(output: Pick<SummaryOutput, "lede" | "summary_short" | "sections" | "glossary" | "takeaways">): number {
  const parts: string[] = [output.lede, ...output.summary_short, ...output.takeaways];
  for (const s of output.sections) {
    parts.push(s.heading, s.body, ...s.points);
    if (s.callout) parts.push(s.callout.text);
    if (s.table) parts.push(...s.table.headers, ...s.table.rows.flat());
  }
  for (const g of output.glossary) parts.push(g.term, g.meaning);
  const chars = parts.join("").replace(/\*\*/g, "").replace(/\s+/g, "").length;
  return Math.max(1, Math.round(chars / 500));
}

export interface SummarizeResult {
  videoId: string;
  ok: boolean;
  error?: string;
}

export function monthlyLimit(env: Env): number {
  const n = Number.parseInt(env.SUMMARY_MONTHLY_LIMIT ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_SUMMARY_MONTHLY_LIMIT;
}

/** 日本時間の今月 1 日 0 時（UNIX ミリ秒） */
export function startOfMonthJst(nowMs: number): number {
  const jst = new Date(nowMs + 9 * 3600_000);
  return Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), 1) - 9 * 3600_000;
}

export async function summariesThisMonth(db: D1Database, nowMs: number): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM summaries WHERE created_at >= ?1")
    .bind(startOfMonthJst(nowMs))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** 自動で要約する候補：最近わざわざ触れた（高評価・ラン用・記録）エンジニア系の動画 */
export async function summaryCandidates(db: D1Database, limit: number, nowMs: number): Promise<string[]> {
  const res = await db
    .prepare(
      `SELECT v.id FROM videos v
       WHERE v.category_major = 'エンジニア' AND v.summary_status IS NULL AND v.summary_attempts < ?1
         AND v.duration_seconds BETWEEN 60 AND ?2
         AND EXISTS (SELECT 1 FROM video_events e WHERE e.video_id = v.id
                     AND e.source IN ('like', 'playlist', 'capture') AND e.occurred_at >= ?3)
       ORDER BY (SELECT MAX(occurred_at) FROM video_events e WHERE e.video_id = v.id) DESC
       LIMIT ?4`,
    )
    .bind(MAX_ATTEMPTS, MAX_AUTO_DURATION_SECONDS, nowMs - RECENT_WINDOW_MS, limit)
    .all<{ id: string }>();
  return res.results.map((r) => r.id);
}

export interface SummaryDeps {
  transcribe?: (env: Env, videoId: string) => Promise<{ text: string; model: string }>;
  summarize?: (env: Env, input: SummaryInput) => Promise<{ output: SummaryOutput; inputTokens: number; outputTokens: number }>;
}

export interface SummaryInput {
  title: string;
  channelTitle: string;
  description: string;
  transcript: string;
}

/** Claude Sonnet に文字起こしを渡し、要約・概念・クイズをまとめて JSON で受け取る */
export async function summarizeWithClaude(
  env: Env,
  input: SummaryInput,
): Promise<{ output: SummaryOutput; inputTokens: number; outputTokens: number }> {
  const client = anthropicClient(env);
  const response = await client.beta.messages.parse({
    model: MODEL_SUMMARY,
    max_tokens: 16000,
    // 安全判定で断られたときは、サーバー側で別のモデルが引き継ぐ（Sonnet 5.5 の推奨設定）
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { format: betaZodOutputFormat(SummarySchema), effort: "medium" },
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `タイトル：${input.title}\nチャンネル：${input.channelTitle}\n\n概要欄：\n${input.description}\n\n文字起こし：\n${input.transcript}`,
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined to summarize this video");
  if (response.stop_reason === "max_tokens") throw new Error("Summary was cut off (max_tokens)");
  if (!response.parsed_output) throw new Error("Summary could not be parsed");
  return {
    output: response.parsed_output,
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };
}

export function conceptKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/[\s・･_\-‐–—]+/g, "");
}

/** 1 本の動画について、文字起こし → 要約・クイズ作成 → 保存 までを行う */
export async function summarizeVideo(
  env: Env,
  videoId: string,
  deps: SummaryDeps = {},
  nowMs = Date.now(),
): Promise<SummarizeResult> {
  const transcribe = deps.transcribe ?? transcribeWithGemini;
  const summarize = deps.summarize ?? summarizeWithClaude;
  const video = await env.DB.prepare(
    "SELECT id, title, channel_title, description, category_major, category_minor FROM videos WHERE id = ?1",
  )
    .bind(videoId)
    .first<{
      id: string;
      title: string | null;
      channel_title: string | null;
      description: string | null;
      category_major: string | null;
      category_minor: string | null;
    }>();
  if (!video) return { videoId, ok: false, error: "not_found" };

  try {
    let transcript = await env.DB.prepare("SELECT text FROM transcripts WHERE video_id = ?1")
      .bind(videoId)
      .first<{ text: string }>();
    if (!transcript) {
      const t = await transcribe(env, videoId);
      await env.DB.prepare(
        "INSERT INTO transcripts (video_id, text, source, model, created_at) VALUES (?1, ?2, 'gemini', ?3, ?4)",
      )
        .bind(videoId, t.text, t.model, nowMs)
        .run();
      transcript = { text: t.text };
    }

    const { output, inputTokens, outputTokens } = await summarize(env, {
      title: video.title ?? "",
      channelTitle: video.channel_title ?? "",
      description: video.description ?? "",
      transcript: transcript.text,
    });
    await saveSummary(env.DB, video, output, { inputTokens, outputTokens }, nowMs);
    return { videoId, ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("summarize failed", videoId, err);
    await env.DB.prepare(
      `UPDATE videos SET summary_attempts = summary_attempts + 1, summary_error = ?2,
         summary_status = CASE WHEN summary_attempts + 1 >= ?3 THEN 'failed' ELSE summary_status END
       WHERE id = ?1`,
    )
      .bind(videoId, message.slice(0, 500), MAX_ATTEMPTS)
      .run();
    return { videoId, ok: false, error: message };
  }
}

/** 列の数がそろわない行は捨てる（崩れた表を出さない） */
function cleanTable(table: SummaryOutput["sections"][number]["table"]) {
  if (!table || table.headers.length < 2) return null;
  const rows = table.rows.filter((r) => r.length === table.headers.length);
  return rows.length ? { headers: table.headers, rows } : null;
}

async function saveSummary(
  db: D1Database,
  video: { id: string; category_major: string | null; category_minor: string | null },
  output: SummaryOutput,
  usage: { inputTokens: number; outputTokens: number },
  nowMs: number,
): Promise<void> {
  const firstDue = nextReviewDayStart(nowMs); // 初回は翌日に出題
  await db.batch([
    db
      .prepare(
        `INSERT INTO summaries (video_id, short, chapters, next_to_learn, article, model, input_tokens, output_tokens, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (video_id) DO UPDATE SET short = excluded.short, chapters = excluded.chapters,
           next_to_learn = excluded.next_to_learn, article = excluded.article, model = excluded.model,
           input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens, created_at = excluded.created_at`,
      )
      .bind(
        video.id,
        JSON.stringify(output.summary_short),
        JSON.stringify(
          output.sections.map((c) => ({
            startSeconds: c.start_seconds,
            title: c.heading,
            body: c.body,
            points: c.points,
            callout: c.callout,
            table: cleanTable(c.table),
          })),
        ),
        JSON.stringify(output.next_to_learn),
        JSON.stringify({
          headline: output.headline,
          lede: output.lede,
          glossary: output.glossary,
          takeaways: output.takeaways,
          readingMinutes: readingMinutes(output),
        }),
        MODEL_SUMMARY,
        usage.inputTokens,
        usage.outputTokens,
        nowMs,
      ),
    // 作り直したときに古い問題が残らないようにする
    db.prepare("DELETE FROM quiz_cards WHERE video_id = ?1 AND reps = 0").bind(video.id),
    db
      .prepare("UPDATE videos SET summary_status = 'done', summary_error = NULL, updated_at = ?2 WHERE id = ?1")
      .bind(video.id, nowMs),
  ]);

  for (const concept of output.concepts) {
    const key = conceptKey(concept.name);
    if (!key) continue;
    const row = await db
      .prepare(
        `INSERT INTO concepts (key, name, category_major, category_minor, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (key) DO UPDATE SET name = concepts.name
         RETURNING id`,
      )
      .bind(key, concept.name.trim(), video.category_major, video.category_minor, nowMs)
      .first<{ id: number }>();
    if (!row) continue;
    const stmts: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO concept_videos (concept_id, video_id, explanation) VALUES (?1, ?2, ?3)
           ON CONFLICT (concept_id, video_id) DO UPDATE SET explanation = excluded.explanation`,
        )
        .bind(row.id, video.id, concept.explanation),
    ];
    for (const q of concept.quiz.slice(0, 3)) {
      const choices = q.kind === "choice" && q.choices && q.choices.length >= 2 ? q.choices : null;
      const kind = q.kind === "choice" && !choices ? "short" : q.kind;
      const card = createEmptyCard(new Date(firstDue));
      stmts.push(
        db
          .prepare(
            `INSERT INTO quiz_cards (concept_id, video_id, kind, question, choices, answer, explanation, evidence_seconds, fsrs, due, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
          )
          .bind(
            row.id,
            video.id,
            kind,
            q.question,
            choices ? JSON.stringify(choices) : null,
            q.answer,
            q.explanation,
            q.evidence_seconds,
            JSON.stringify(card),
            firstDue,
            nowMs,
          ),
      );
    }
    await db.batch(stmts);
  }
}

export interface SummaryRunResult {
  done: number;
  failed: number;
  skippedByLimit: boolean;
  error?: string;
}

/** 定期実行：月の上限の範囲で、候補の動画を数本ずつ要約する */
export async function summarizePending(env: Env, deps: SummaryDeps = {}, nowMs = Date.now()): Promise<SummaryRunResult> {
  const result: SummaryRunResult = { done: 0, failed: 0, skippedByLimit: false };
  if (!env.ANTHROPIC_API_KEY || !env.GEMINI_API_KEY) {
    result.error = "ANTHROPIC_API_KEY or GEMINI_API_KEY is not set";
    return result;
  }
  const left = monthlyLimit(env) - (await summariesThisMonth(env.DB, nowMs));
  if (left <= 0) {
    result.skippedByLimit = true;
    return result;
  }
  const ids = await summaryCandidates(env.DB, Math.min(SUMMARIES_PER_RUN, left), nowMs);
  for (const id of ids) {
    const r = await summarizeVideo(env, id, deps, nowMs);
    if (r.ok) result.done++;
    else result.failed++;
  }
  return result;
}
