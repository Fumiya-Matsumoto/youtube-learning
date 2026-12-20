import { reviewDayStart } from "../review/schedule";
import { DAILY_REVIEW_COUNT, type ReviewCard } from "../review/review";

const DAY_MS = 24 * 3600_000;

/** 復習した日が何日続いているか（今日まだなら昨日までの連続でよい） */
export async function reviewStreak(db: D1Database, nowMs = Date.now()): Promise<number> {
  const res = await db
    .prepare("SELECT reviewed_at FROM review_logs WHERE reviewed_at >= ?1 ORDER BY reviewed_at DESC")
    .bind(nowMs - 400 * DAY_MS)
    .all<{ reviewed_at: number }>();
  const days = new Set(res.results.map((r) => reviewDayStart(r.reviewed_at)));
  let day = reviewDayStart(nowMs);
  if (!days.has(day)) day -= DAY_MS;
  let streak = 0;
  while (days.has(day)) {
    streak++;
    day -= DAY_MS;
  }
  return streak;
}

/** 定着度を 0〜5 のドットにする。FSRS の安定度（何日くらい覚えていられるか）を対数で区切る */
export function masteryDots(avgStabilityDays: number | null, reps: number): number {
  if (!reps || avgStabilityDays == null) return 0;
  return Math.max(1, Math.min(5, Math.round(Math.log2(1 + avgStabilityDays))));
}

export interface HomeSummaryCard {
  videoId: string;
  title: string | null;
  headline: string | null;
  readingMinutes: number | null;
  firstLine: string | null;
  categoryMajor: string | null;
  categoryMinor: string | null;
  createdAt: number;
}

export interface HomeData {
  review: { remaining: number; answeredToday: number; goal: number; streak: number };
  summaries: HomeSummaryCard[];
}

export async function homeData(
  db: D1Database,
  review: { cards: unknown[]; answeredToday: number },
  nowMs = Date.now(),
): Promise<HomeData> {
  const [streak, sums] = await Promise.all([
    reviewStreak(db, nowMs),
    db
      .prepare(
        `SELECT s.video_id, v.title, s.short, s.article, v.category_major, v.category_minor, s.created_at
         FROM summaries s JOIN videos v ON v.id = s.video_id ORDER BY s.created_at DESC LIMIT 10`,
      )
      .all<{ video_id: string; title: string | null; short: string; article: string | null; category_major: string | null; category_minor: string | null; created_at: number }>(),
  ]);
  return {
    review: { remaining: review.cards.length, answeredToday: review.answeredToday, goal: DAILY_REVIEW_COUNT, streak },
    summaries: sums.results.map((r) => {
      const article = r.article ? (JSON.parse(r.article) as { headline?: string; readingMinutes?: number }) : null;
      return {
      videoId: r.video_id,
      title: r.title,
      headline: article?.headline ?? null,
      readingMinutes: article?.readingMinutes ?? null,
      firstLine: (JSON.parse(r.short) as string[])[0] ?? null,
      categoryMajor: r.category_major,
      categoryMinor: r.category_minor,
      createdAt: r.created_at,
      };
    }),
  };
}

export interface QueueItem {
  id: string;
  title: string | null;
  channelTitle: string | null;
  durationSeconds: number | null;
  categoryMajor: string | null;
  categoryMinor: string | null;
  addedAt: number;
  hasSummary: boolean;
}

/**
 * 「ラン用」リストにあって、まだ聞いていない動画。
 * リストに入れたあとで視聴履歴か記録が入ったもの、自分で「済み」にしたものは外す。
 */
export async function runQueue(db: D1Database, limit = 50): Promise<QueueItem[]> {
  const res = await db
    .prepare(
      `SELECT v.id, v.title, v.channel_title, v.duration_seconds, v.category_major, v.category_minor,
              p.added_at, (SELECT 1 FROM summaries s WHERE s.video_id = v.id) AS has_summary
       FROM (SELECT video_id, MAX(occurred_at) AS added_at FROM video_events WHERE source = 'playlist' GROUP BY video_id) p
       JOIN videos v ON v.id = p.video_id
       WHERE NOT EXISTS (
         SELECT 1 FROM video_events e WHERE e.video_id = p.video_id AND e.source IN ('takeout', 'capture') AND e.occurred_at > p.added_at
       )
         AND COALESCE(v.watched, 0) = 0
       ORDER BY p.added_at DESC LIMIT ?1`,
    )
    .bind(limit)
    .all<{
      id: string;
      title: string | null;
      channel_title: string | null;
      duration_seconds: number | null;
      category_major: string | null;
      category_minor: string | null;
      added_at: number;
      has_summary: number | null;
    }>();
  return res.results.map((r) => ({
    id: r.id,
    title: r.title,
    channelTitle: r.channel_title,
    durationSeconds: r.duration_seconds,
    categoryMajor: r.category_major,
    categoryMinor: r.category_minor,
    addedAt: r.added_at,
    hasSummary: !!r.has_summary,
  }));
}

export interface ConceptInsight {
  id: number;
  name: string;
  explanation: string | null;
  cards: number;
  dots: number;
  nextDue: number | null;
  answers: number;
  correctRate: number | null;
  otherVideos: { id: string; title: string | null }[];
}

/** 動画の詳細に出す「学べる概念」：定着度・次の出題日・同じ概念を扱う別の動画 */
export async function conceptInsights(db: D1Database, videoId: string): Promise<ConceptInsight[]> {
  const res = await db
    .prepare(
      `SELECT c.id, c.name, cv.explanation,
              COUNT(q.id) AS cards, MIN(q.due) AS next_due, SUM(q.reps) AS reps,
              AVG(CASE WHEN q.reps > 0 THEN json_extract(q.fsrs, '$.stability') END) AS stability,
              (SELECT COUNT(*) FROM review_logs l JOIN quiz_cards q2 ON q2.id = l.card_id WHERE q2.concept_id = c.id) AS answers,
              (SELECT SUM(COALESCE(l.correct, 0)) FROM review_logs l JOIN quiz_cards q2 ON q2.id = l.card_id WHERE q2.concept_id = c.id) AS correct
       FROM concept_videos cv JOIN concepts c ON c.id = cv.concept_id
       LEFT JOIN quiz_cards q ON q.concept_id = c.id AND q.suspended = 0
       WHERE cv.video_id = ?1
       GROUP BY c.id ORDER BY c.id`,
    )
    .bind(videoId)
    .all<{
      id: number;
      name: string;
      explanation: string | null;
      cards: number;
      next_due: number | null;
      reps: number | null;
      stability: number | null;
      answers: number;
      correct: number | null;
    }>();
  const out: ConceptInsight[] = [];
  for (const r of res.results) {
    const others = await db
      .prepare(
        `SELECT v.id, v.title FROM concept_videos cv JOIN videos v ON v.id = cv.video_id
         WHERE cv.concept_id = ?1 AND cv.video_id != ?2 LIMIT 5`,
      )
      .bind(r.id, videoId)
      .all<{ id: string; title: string | null }>();
    out.push({
      id: r.id,
      name: r.name,
      explanation: r.explanation,
      cards: r.cards,
      dots: masteryDots(r.stability, r.reps ?? 0),
      nextDue: r.next_due,
      answers: r.answers,
      correctRate: r.answers ? (r.correct ?? 0) / r.answers : null,
      otherVideos: others.results,
    });
  }
  return out;
}

/** この動画の問題だけで復習する（期限前でも出す） */
export async function cardsForVideo(db: D1Database, videoId: string): Promise<ReviewCard[]> {
  const res = await db
    .prepare(
      `SELECT q.id, q.kind, q.question, q.choices, q.answer, q.explanation, q.evidence_seconds,
              c.name AS concept_name, q.video_id, v.title AS video_title, q.reps
       FROM quiz_cards q JOIN concepts c ON c.id = q.concept_id JOIN videos v ON v.id = q.video_id
       WHERE q.video_id = ?1 AND q.suspended = 0 ORDER BY q.due, q.id LIMIT 10`,
    )
    .bind(videoId)
    .all<{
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
    }>();
  return res.results.map((r) => ({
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
  }));
}
