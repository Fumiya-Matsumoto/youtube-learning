export interface Me {
  email: string;
  google: { connected: boolean; scope?: string | null };
}

export type EventSource = "like" | "playlist" | "capture" | "takeout";

export interface VideoItem {
  id: string;
  title: string | null;
  channelTitle: string | null;
  durationSeconds: number | null;
  categoryMajor: string | null;
  categoryMinor: string | null;
  lastSeenAt: number;
  sources: EventSource[];
  progress: VideoProgress;
}

/** 学習の段階：0 まだ・1 聞いた・2 記事を読んだ・3 全問解いた・4 定着 */
export type Stage = 0 | 1 | 2 | 3 | 4;

export interface VideoProgress {
  watched: boolean;
  favorite: boolean;
  articleRead: boolean;
  stage: Stage;
}

export interface QuizStats {
  answers: number;
  correct: number;
  correctRate: number | null;
  lastAnsweredAt: number | null;
}

export interface LearningStats {
  total: QuizStats;
  last30: QuizStats;
  weeks: { start: number; answers: number; correctRate: number | null }[];
  stages: number[];
  videos: number;
  watched: number;
  favorites: number;
  articlesRead: number;
  cards: { total: number; started: number; mastered: number };
}

export type VideoFilter = "favorite" | "todo" | "done";

export interface SyncResult {
  at: number;
  likesAdded: number;
  runPlaylistAdded: number;
  runPlaylistFound: boolean;
  metadataFetched: number;
  error?: string;
}

export interface HomeData {
  review: { remaining: number; answeredToday: number; goal: number; streak: number };
  summaries: {
    videoId: string;
    title: string | null;
    headline: string | null;
    readingMinutes: number | null;
    firstLine: string | null;
    categoryMajor: string | null;
    categoryMinor: string | null;
    createdAt: number;
  }[];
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

export interface NextItem {
  videoId: string;
  title: string | null;
  channelTitle: string | null;
  durationSeconds: number | null;
  sourceVideoId?: string;
  sourceTitle?: string | null;
}

export interface CategoryRow {
  major: string;
  minor: string;
  count: number;
}

export interface MasteryRow {
  major: string | null;
  minor: string | null;
  concepts: number;
  cards: number;
  reviews: number;
  correctRate: number | null;
}

export interface QuizCard {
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
}

export type CalloutKind = "tip" | "example" | "warning" | "quote";

export interface ArticleSection {
  startSeconds: number;
  title: string;
  points: string[];
  body?: string;
  callout?: { kind: CalloutKind; text: string } | null;
  table?: { headers: string[]; rows: string[][] } | null;
}

export interface VideoDetailData {
  video: {
    id: string;
    title: string | null;
    channel_title: string | null;
    duration_seconds: number | null;
    category_major: string | null;
    category_minor: string | null;
    summary_status: string | null;
    summary_error: string | null;
    ai_tags: string[];
  };
  summary: {
    short: string[];
    chapters: ArticleSection[];
    nextToLearn: string[];
    /** 記事の形になる前の要約では null */
    article: {
      headline: string;
      lede: string;
      glossary: { term: string; meaning: string }[];
      takeaways: string[];
      readingMinutes: number;
    } | null;
  } | null;
  concepts: {
    id: number;
    name: string;
    explanation: string | null;
    cards: number;
    dots: number;
    nextDue: number | null;
    answers: number;
    correctRate: number | null;
    otherVideos: { id: string; title: string | null }[];
  }[];
  progress: VideoProgress;
  quiz: QuizStats;
  sources: EventSource[];
  lastSeenAt: number | null;
  nextVideos: { video_id: string; title: string | null; channel_title: string | null; duration_seconds: number | null }[];
}

export class UnauthorizedError extends Error {}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`API error ${status}`);
  }
}

async function handle<T>(res: Response): Promise<T> {
  if (res.status === 401) throw new UnauthorizedError();
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export async function apiGet<T>(path: string): Promise<T> {
  return handle<T>(await fetch(path, { credentials: "same-origin" }));
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return handle<T>(
    await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return handle<T>(
    await fetch(path, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

let categoriesCache: Promise<{ categories: CategoryRow[]; uncategorized: number }> | null = null;
export function fetchCategories(force = false) {
  if (!categoriesCache || force) categoriesCache = apiGet("/api/categories");
  return categoriesCache;
}
