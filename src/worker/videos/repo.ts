import { PROGRESS_COLUMNS, type ProgressRow, toProgress, type VideoProgress, WATCHED_SQL } from "../learning/progress";
import type { VideoMetadata } from "../youtube/client";

export type EventSource = "like" | "playlist" | "capture" | "takeout";

export interface NewEvent {
  videoId: string;
  source: EventSource;
  occurredAt: number;
  /** 分かっていれば仮のタイトル（詳細を取る前に一覧で出すため） */
  title?: string;
  channelTitle?: string;
}

/**
 * 動画と「触れた記録」をまとめて登録する。すでにある記録は無視し、新しく入った記録の数を返す。
 */
export async function recordEvents(db: D1Database, events: NewEvent[], nowMs = Date.now()): Promise<number> {
  if (events.length === 0) return 0;
  const stmts: D1PreparedStatement[] = [];
  for (const e of events) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO videos (id, title, channel_title, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
           ON CONFLICT (id) DO UPDATE SET
             title = COALESCE(videos.title, excluded.title),
             channel_title = COALESCE(videos.channel_title, excluded.channel_title)`,
        )
        .bind(e.videoId, e.title || null, e.channelTitle || null, nowMs),
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO video_events (video_id, source, occurred_at, created_at) VALUES (?1, ?2, ?3, ?4)
           ON CONFLICT (video_id, source, occurred_at) DO NOTHING`,
        )
        .bind(e.videoId, e.source, e.occurredAt, nowMs),
    );
  }
  let inserted = 0;
  // D1 の 1 回のバッチが大きくなりすぎないよう分ける
  for (let i = 0; i < stmts.length; i += 100) {
    const results = await db.batch(stmts.slice(i, i + 100));
    results.forEach((r, idx) => {
      if ((i + idx) % 2 === 1) inserted += r.meta.changes ?? 0;
    });
  }
  return inserted;
}

/** 同じ動画・同じ経路の記録がすでにあるか（共有メニューの二重送信対策） */
export async function hasRecentEvent(
  db: D1Database,
  videoId: string,
  source: EventSource,
  sinceMs: number,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS hit FROM video_events WHERE video_id = ?1 AND source = ?2 AND occurred_at >= ?3 LIMIT 1")
    .bind(videoId, source, sinceMs)
    .first<{ hit: number }>();
  return !!row;
}

export async function videoIdsMissingMetadata(db: D1Database, limit: number): Promise<string[]> {
  const res = await db
    .prepare("SELECT id FROM videos WHERE metadata_fetched_at IS NULL ORDER BY created_at DESC LIMIT ?1")
    .bind(limit)
    .all<{ id: string }>();
  return res.results.map((r) => r.id);
}

/**
 * YouTube から取った詳細を保存する。requestedIds のうち返ってこなかった動画（削除・非公開）は
 * 取得済みの印だけ付けて、何度も問い合わせないようにする。
 */
export async function saveMetadata(
  db: D1Database,
  requestedIds: string[],
  metas: VideoMetadata[],
  nowMs = Date.now(),
): Promise<void> {
  const found = new Set(metas.map((m) => m.id));
  const stmts: D1PreparedStatement[] = metas.map((m) =>
    db
      .prepare(
        `UPDATE videos SET title = ?2, description = ?3, channel_id = ?4, channel_title = ?5, tags = ?6,
           duration_seconds = ?7, published_at = ?8, metadata_fetched_at = ?9, updated_at = ?9
         WHERE id = ?1`,
      )
      .bind(
        m.id,
        m.title,
        m.description,
        m.channelId,
        m.channelTitle,
        JSON.stringify(m.tags),
        m.durationSeconds,
        m.publishedAt,
        nowMs,
      ),
  );
  for (const id of requestedIds) {
    if (!found.has(id)) {
      stmts.push(
        db.prepare("UPDATE videos SET metadata_fetched_at = ?2, updated_at = ?2 WHERE id = ?1").bind(id, nowMs),
      );
    }
  }
  for (let i = 0; i < stmts.length; i += 100) {
    await db.batch(stmts.slice(i, i + 100));
  }
}

export interface VideoListItem {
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

export type VideoFilter = "favorite" | "todo" | "done";

/** 最後に触れた日時の新しい順に動画を並べる。filter で「いいね」「まだ」「済み」に絞れる */
export async function listRecentVideos(
  db: D1Database,
  opts: { limit: number; before?: number; major?: string; minor?: string; filter?: VideoFilter },
): Promise<VideoListItem[]> {
  const where: string[] = [];
  const binds: unknown[] = [];
  if (opts.major) {
    binds.push(opts.major);
    where.push(`v.category_major = ?${binds.length}`);
  }
  if (opts.minor) {
    binds.push(opts.minor);
    where.push(`v.category_minor = ?${binds.length}`);
  }
  if (opts.filter === "favorite") where.push("v.favorite_at IS NOT NULL");
  if (opts.filter === "todo") where.push(`NOT ${WATCHED_SQL}`);
  if (opts.filter === "done") where.push(WATCHED_SQL);
  binds.push(opts.before ?? Number.MAX_SAFE_INTEGER);
  const beforeIdx = binds.length;
  binds.push(opts.limit);
  const limitIdx = binds.length;
  const res = await db
    .prepare(
      `SELECT v.id, v.title, v.channel_title, v.duration_seconds, v.category_major, v.category_minor,
              MAX(e.occurred_at) AS last_seen_at, GROUP_CONCAT(DISTINCT e.source) AS sources,
              ${PROGRESS_COLUMNS}
       FROM videos v JOIN video_events e ON e.video_id = v.id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       GROUP BY v.id
       HAVING MAX(e.occurred_at) < ?${beforeIdx}
       ORDER BY last_seen_at DESC
       LIMIT ?${limitIdx}`,
    )
    .bind(...binds)
    .all<
      {
        id: string;
        title: string | null;
        channel_title: string | null;
        duration_seconds: number | null;
        category_major: string | null;
        category_minor: string | null;
        last_seen_at: number;
        sources: string | null;
      } & ProgressRow
    >();
  return res.results.map((r) => ({
    id: r.id,
    title: r.title,
    channelTitle: r.channel_title,
    durationSeconds: r.duration_seconds,
    categoryMajor: r.category_major,
    categoryMinor: r.category_minor,
    lastSeenAt: r.last_seen_at,
    sources: (r.sources?.split(",") ?? []) as EventSource[],
    progress: toProgress(r),
  }));
}

export async function getSyncState<T>(db: D1Database, key: string): Promise<T | null> {
  const row = await db.prepare("SELECT value FROM sync_state WHERE key = ?1").bind(key).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : null;
}

export async function setSyncState(db: D1Database, key: string, value: unknown, nowMs = Date.now()): Promise<void> {
  await db
    .prepare(
      `INSERT INTO sync_state (key, value, updated_at) VALUES (?1, ?2, ?3)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(value), nowMs)
    .run();
}
