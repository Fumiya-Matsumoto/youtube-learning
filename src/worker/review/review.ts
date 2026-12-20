import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { fsrs, type Card, type Grade } from "ts-fsrs";
import type { Env } from "../env";
import { anthropicClient, MODEL_SUMMARY } from "../ai/anthropic";
import { judgeCorrect } from "../learning/progress";
import { endOfReviewDay, reviewDayStart } from "./schedule";

/** 1 日に出す問題数 */
export const DAILY_REVIEW_COUNT = 5;

// 1 日 1 回の復習なので、分単位の学習ステップは使わず日数だけで間隔を決める
const scheduler = fsrs({ enable_short_term: false, enable_fuzz: true });

export interface ReviewCard {
  id: number;
  kind: "choice" | "short" | "why";
  question: string;
  choices: string[] | null;
  answer: string;
  explanation: string;
  evidenceSeconds: number | null;
  conceptName: string;
  videoId: string;
  videoTitle: string | null;
  reps: number;
}

interface CardRow {
  id: number;
  kind: ReviewCard["kind"];
  question: string;
  choices: string | null;
  answer: string;
  explanation: string;
  evidence_seconds: number | null;
  concept_name: string;
  video_id: string;
  video_title: string | null;
  reps: number;
}

function toCard(r: CardRow): ReviewCard {
  return {
    id: r.id,
    kind: r.kind,
    question: r.question,
    choices: r.choices ? (JSON.parse(r.choices) as string[]) : null,
    answer: r.answer,
    explanation: r.explanation,
    evidenceSeconds: r.evidence_seconds,
    conceptName: r.concept_name,
    videoId: r.video_id,
    videoTitle: r.video_title,
    reps: r.reps,
  };
}

/**
 * 今日の復習。今日までに期限が来た問題から、同じ概念が重ならないように最大 5 問。
 * 今日すでに答えた数を引くので、何度開いても 1 日 5 問まで。
 */
export async function todaysReview(db: D1Database, nowMs = Date.now()): Promise<{ cards: ReviewCard[]; answeredToday: number; dueTotal: number }> {
  const dayStart = reviewDayStart(nowMs);
  const answered = await db
    .prepare("SELECT COUNT(DISTINCT card_id) AS n FROM review_logs WHERE reviewed_at >= ?1")
    .bind(dayStart)
    .first<{ n: number }>();
  const answeredToday = answered?.n ?? 0;
  const dueRows = await db
    .prepare(
      `SELECT q.id, q.kind, q.question, q.choices, q.answer, q.explanation, q.evidence_seconds, q.concept_id,
              c.name AS concept_name, q.video_id, v.title AS video_title, q.reps
       FROM quiz_cards q JOIN concepts c ON c.id = q.concept_id JOIN videos v ON v.id = q.video_id
       WHERE q.suspended = 0 AND q.due < ?1
         AND (q.last_review IS NULL OR q.last_review < ?2)
       ORDER BY q.due ASC, q.id ASC
       LIMIT 200`,
    )
    .bind(endOfReviewDay(nowMs), dayStart)
    .all<CardRow & { concept_id: number }>();

  const slots = Math.max(0, DAILY_REVIEW_COUNT - answeredToday);
  const seen = new Set<number>();
  const picked: ReviewCard[] = [];
  for (const r of dueRows.results) {
    if (picked.length >= slots) break;
    if (seen.has(r.concept_id)) continue;
    seen.add(r.concept_id);
    picked.push(toCard(r));
  }
  return { cards: picked, answeredToday, dueTotal: dueRows.results.length };
}

/** 4 段階の自己評価（1 分からない / 2 自信ない / 3 分かる / 4 簡単）で次の出題日を決める */
export async function answerCard(
  db: D1Database,
  cardId: number,
  rating: number,
  extra: { answerText?: string; grade?: string; gradeComment?: string } = {},
  nowMs = Date.now(),
): Promise<{ due: number; correct: 0 | 1 } | null> {
  if (![1, 2, 3, 4].includes(rating)) throw new Error("invalid_rating");
  const row = await db
    .prepare("SELECT fsrs, kind, answer FROM quiz_cards WHERE id = ?1")
    .bind(cardId)
    .first<{ fsrs: string; kind: string; answer: string }>();
  if (!row) return null;
  const stored = JSON.parse(row.fsrs) as Card;
  const correct = judgeCorrect(row, rating, extra);
  const now = new Date(nowMs);
  const { card } = scheduler.next(
    { ...stored, due: new Date(stored.due), last_review: stored.last_review ? new Date(stored.last_review) : undefined },
    now,
    rating as Grade,
  );
  // 次の出題は「その日の始まり」にそろえる（朝に開いたら出ている状態にする）
  const due = reviewDayStart(card.due.getTime());
  await db.batch([
    db
      .prepare(
        "UPDATE quiz_cards SET fsrs = ?2, due = ?3, reps = ?4, lapses = ?5, last_review = ?6 WHERE id = ?1",
      )
      .bind(cardId, JSON.stringify(card), due, card.reps, card.lapses, nowMs),
    db
      .prepare(
        `INSERT INTO review_logs (card_id, rating, answer_text, grade, grade_comment, correct, reviewed_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(cardId, rating, extra.answerText ?? null, extra.grade ?? null, extra.gradeComment ?? null, correct, nowMs),
  ]);
  return { due, correct };
}

const GradeSchema = z.object({
  grade: z.enum(["pass", "close", "fail"]),
  comment: z.string(),
});

/** 記述式の答えを Claude に採点してもらう（合格／惜しい／不合格と一言コメント） */
export async function gradeAnswer(
  env: Env,
  card: { question: string; answer: string; explanation: string },
  userAnswer: string,
): Promise<z.infer<typeof GradeSchema>> {
  const client = anthropicClient(env);
  const response = await client.beta.messages.parse({
    model: MODEL_SUMMARY,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { format: betaZodOutputFormat(GradeSchema), effort: "low" },
    system:
      "あなたは学習アプリの採点係です。正解例と解説を基準に、学習者の答えを pass（要点を押さえている）、close（方向は合っているが大事な点が欠けている）、fail（違う）のどれかで判定し、日本語で 1〜2 文のコメントを返します。言い回しの違いや誤字は気にしません。",
    messages: [
      {
        role: "user",
        content: `問題：${card.question}\n正解例：${card.answer}\n解説：${card.explanation}\n\n学習者の答え：${userAnswer.slice(0, 2000)}`,
      },
    ],
  });
  if (!response.parsed_output) throw new Error("grading failed");
  return response.parsed_output;
}

/** カテゴリ別の定着度（直近の正答率と問題数） */
export async function masteryByCategory(db: D1Database, nowMs = Date.now()) {
  const res = await db
    .prepare(
      `SELECT c.category_major AS major, c.category_minor AS minor,
              COUNT(DISTINCT c.id) AS concepts,
              COUNT(DISTINCT q.id) AS cards,
              SUM(COALESCE(l.correct, CASE WHEN l.rating >= 3 THEN 1 ELSE 0 END)) AS good,
              COUNT(l.id) AS reviews
       FROM concepts c
       JOIN quiz_cards q ON q.concept_id = c.id
       LEFT JOIN review_logs l ON l.card_id = q.id AND l.reviewed_at >= ?1
       GROUP BY c.category_major, c.category_minor
       ORDER BY c.category_major, c.category_minor`,
    )
    .bind(nowMs - 30 * 24 * 3600_000)
    .all<{ major: string | null; minor: string | null; concepts: number; cards: number; good: number | null; reviews: number }>();
  return res.results.map((r) => ({
    major: r.major,
    minor: r.minor,
    concepts: r.concepts,
    cards: r.cards,
    reviews: r.reviews,
    correctRate: r.reviews ? (r.good ?? 0) / r.reviews : null,
  }));
}
