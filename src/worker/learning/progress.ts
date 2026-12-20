import { reviewDayStart } from "../review/schedule";

/** 1 問の記憶の安定度（FSRS の stability、日）がこれ以上なら定着とみなす。ひし形 4 つ以上にあたる */
export const MASTERED_STABILITY_DAYS = 10;

/** 学習の段階：0 まだ・1 聞いた・2 記事を読んだ・3 全問解いた・4 定着 */
export type Stage = 0 | 1 | 2 | 3 | 4;
export const STAGE_COUNT = 5;

export interface ProgressRow {
  watched: number | null;
  favorite_at: number | null;
  article_read_at: number | null;
  has_takeout: number | null;
  cards: number | null;
  answered: number | null;
  mastered: number | null;
}

/** videos v に付けて読む、学習の進み具合の列 */
export const PROGRESS_COLUMNS = `v.watched, v.favorite_at, v.article_read_at,
  EXISTS (SELECT 1 FROM video_events t WHERE t.video_id = v.id AND t.source = 'takeout') AS has_takeout,
  (SELECT COUNT(*) FROM quiz_cards q WHERE q.video_id = v.id AND q.suspended = 0) AS cards,
  (SELECT COUNT(*) FROM quiz_cards q WHERE q.video_id = v.id AND q.suspended = 0 AND q.reps > 0) AS answered,
  (SELECT COUNT(*) FROM quiz_cards q WHERE q.video_id = v.id AND q.suspended = 0 AND q.reps > 0
     AND json_extract(q.fsrs, '$.stability') >= ${MASTERED_STABILITY_DAYS}) AS mastered`;

/** SQL で「済み」かどうか（自分で決めた印が優先、なければ視聴履歴） */
export const WATCHED_SQL = `(COALESCE(v.watched, -1) = 1 OR (v.watched IS NULL AND EXISTS (SELECT 1 FROM video_events t WHERE t.video_id = v.id AND t.source = 'takeout')))`;

export function isWatched(r: Pick<ProgressRow, "watched" | "has_takeout">): boolean {
  return r.watched === 1 || (r.watched == null && !!r.has_takeout);
}

export function stageOf(r: ProgressRow): Stage {
  const cards = r.cards ?? 0;
  if (cards > 0 && (r.mastered ?? 0) >= cards) return 4;
  if (cards > 0 && (r.answered ?? 0) >= cards) return 3;
  if (r.article_read_at != null) return 2;
  if (isWatched(r)) return 1;
  return 0;
}

export interface VideoProgress {
  watched: boolean;
  favorite: boolean;
  articleRead: boolean;
  stage: Stage;
}

export function toProgress(r: ProgressRow): VideoProgress {
  return { watched: isWatched(r), favorite: r.favorite_at != null, articleRead: r.article_read_at != null, stage: stageOf(r) };
}

export async function setWatched(db: D1Database, videoId: string, on: boolean, nowMs = Date.now()): Promise<boolean> {
  const r = await db
    .prepare("UPDATE videos SET watched = ?2, watched_at = CASE WHEN ?2 = 1 THEN ?3 ELSE NULL END WHERE id = ?1")
    .bind(videoId, on ? 1 : 0, nowMs)
    .run();
  return r.meta.changes > 0;
}

export async function setFavorite(db: D1Database, videoId: string, on: boolean, nowMs = Date.now()): Promise<boolean> {
  const r = await db.prepare("UPDATE videos SET favorite_at = ?2 WHERE id = ?1").bind(videoId, on ? nowMs : null).run();
  return r.meta.changes > 0;
}

/** 記事を読み終えた。最初に読んだ時刻を残す */
export async function markArticleRead(db: D1Database, videoId: string, nowMs = Date.now()): Promise<boolean> {
  const r = await db
    .prepare("UPDATE videos SET article_read_at = COALESCE(article_read_at, ?2) WHERE id = ?1")
    .bind(videoId, nowMs)
    .run();
  return r.meta.changes > 0;
}

export interface QuizStats {
  answers: number;
  correct: number;
  correctRate: number | null;
  lastAnsweredAt: number | null;
}

function quizStats(answers: number, correct: number, last: number | null): QuizStats {
  return { answers, correct, correctRate: answers ? correct / answers : null, lastAnsweredAt: last };
}

/** この動画の問題に答えた回数と正解率 */
export async function videoQuizStats(db: D1Database, videoId: string): Promise<QuizStats> {
  const r = await db
    .prepare(
      `SELECT COUNT(l.id) AS answers, SUM(COALESCE(l.correct, 0)) AS correct, MAX(l.reviewed_at) AS last
       FROM review_logs l JOIN quiz_cards q ON q.id = l.card_id WHERE q.video_id = ?1`,
    )
    .bind(videoId)
    .first<{ answers: number; correct: number | null; last: number | null }>();
  return quizStats(r?.answers ?? 0, r?.correct ?? 0, r?.last ?? null);
}

export interface WeekStats {
  start: number;
  answers: number;
  correctRate: number | null;
}

export interface LearningStats {
  total: QuizStats;
  last30: QuizStats;
  weeks: WeekStats[];
  /** 学習の段階ごとの動画の本数（0 まだ〜4 定着） */
  stages: number[];
  videos: number;
  watched: number;
  favorites: number;
  articlesRead: number;
  cards: { total: number; started: number; mastered: number };
}

const DAY = 24 * 3600_000;
export const STATS_WEEKS = 8;

/** 復習タブに出す成績：取組数・正解率・週ごとの推移・段階ごとの本数 */
export async function learningStats(db: D1Database, nowMs = Date.now()): Promise<LearningStats> {
  const tomorrow = reviewDayStart(nowMs) + DAY;
  const firstWeek = tomorrow - STATS_WEEKS * 7 * DAY;
  const [total, last30, logs, videos, cards] = await Promise.all([
    db
      .prepare("SELECT COUNT(*) AS answers, SUM(COALESCE(correct, 0)) AS correct, MAX(reviewed_at) AS last FROM review_logs")
      .first<{ answers: number; correct: number | null; last: number | null }>(),
    db
      .prepare(
        "SELECT COUNT(*) AS answers, SUM(COALESCE(correct, 0)) AS correct, MAX(reviewed_at) AS last FROM review_logs WHERE reviewed_at >= ?1",
      )
      .bind(nowMs - 30 * DAY)
      .first<{ answers: number; correct: number | null; last: number | null }>(),
    db
      .prepare("SELECT reviewed_at, correct FROM review_logs WHERE reviewed_at >= ?1")
      .bind(firstWeek)
      .all<{ reviewed_at: number; correct: number | null }>(),
    db.prepare(`SELECT ${PROGRESS_COLUMNS} FROM videos v`).all<ProgressRow>(),
    db
      .prepare(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN reps > 0 THEN 1 ELSE 0 END) AS started,
                SUM(CASE WHEN reps > 0 AND json_extract(fsrs, '$.stability') >= ${MASTERED_STABILITY_DAYS} THEN 1 ELSE 0 END) AS mastered
         FROM quiz_cards WHERE suspended = 0`,
      )
      .first<{ total: number; started: number | null; mastered: number | null }>(),
  ]);

  const weeks: WeekStats[] = Array.from({ length: STATS_WEEKS }, (_, i) => ({ start: firstWeek + i * 7 * DAY, answers: 0, correctRate: null }));
  const correctByWeek = new Array<number>(STATS_WEEKS).fill(0);
  for (const l of logs.results) {
    const i = Math.floor((l.reviewed_at - firstWeek) / (7 * DAY));
    if (i < 0 || i >= STATS_WEEKS) continue;
    weeks[i]!.answers++;
    correctByWeek[i]! += l.correct ?? 0;
  }
  weeks.forEach((w, i) => {
    w.correctRate = w.answers ? correctByWeek[i]! / w.answers : null;
  });

  const stages = new Array<number>(STAGE_COUNT).fill(0);
  let favorites = 0;
  let articlesRead = 0;
  let watched = 0;
  for (const v of videos.results) {
    stages[stageOf(v)]!++;
    if (isWatched(v)) watched++;
    if (v.favorite_at != null) favorites++;
    if (v.article_read_at != null) articlesRead++;
  }

  return {
    total: quizStats(total?.answers ?? 0, total?.correct ?? 0, total?.last ?? null),
    last30: quizStats(last30?.answers ?? 0, last30?.correct ?? 0, last30?.last ?? null),
    weeks,
    stages,
    videos: videos.results.length,
    watched,
    favorites,
    articlesRead,
    cards: { total: cards?.total ?? 0, started: cards?.started ?? 0, mastered: cards?.mastered ?? 0 },
  };
}

/** 答えが合っていたか。四択は選んだ答え、記述式は AI の採点、それ以外は自己評価で決める */
export function judgeCorrect(
  card: { kind: string; answer: string },
  rating: number,
  extra: { answerText?: string; grade?: string },
): 0 | 1 {
  if (card.kind === "choice" && extra.answerText != null) return extra.answerText.trim() === card.answer.trim() ? 1 : 0;
  if (card.kind === "why" && extra.grade) return extra.grade === "pass" ? 1 : 0;
  return rating >= 3 ? 1 : 0;
}
