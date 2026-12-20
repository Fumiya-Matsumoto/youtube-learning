import type { Env } from "../env";
import type { YouTubeClient } from "../youtube/client";
import { findAllVideoIds } from "../youtube/url";

/** 1 回の定期実行で概要欄を見る本数 */
const EXTRACT_BATCH = 100;
/** 1 本の動画から拾う候補の上限（リンク集のような概要欄で溢れないように） */
const MAX_PER_SOURCE = 8;

/**
 * 概要欄に載っている YouTube 動画のリンクを「次の動画」の候補として保存する。
 * わざわざ触れた動画（高評価・ラン用・記録）の概要欄だけを見る。
 */
export async function extractNextVideos(env: Env, yt: YouTubeClient, nowMs = Date.now()): Promise<number> {
  const res = await env.DB.prepare(
    `SELECT v.id, v.description FROM videos v
     WHERE v.next_extracted_at IS NULL AND v.metadata_fetched_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM video_events e WHERE e.video_id = v.id AND e.source IN ('like', 'playlist', 'capture'))
     ORDER BY v.created_at DESC LIMIT ?1`,
  )
    .bind(EXTRACT_BATCH)
    .all<{ id: string; description: string | null }>();
  if (res.results.length === 0) return 0;

  const found: { source: string; videoId: string; position: number }[] = [];
  for (const v of res.results) {
    findAllVideoIds(v.description ?? "")
      .filter((id) => id !== v.id)
      .slice(0, MAX_PER_SOURCE)
      .forEach((id, i) => found.push({ source: v.id, videoId: id, position: i }));
  }

  const uniqueIds = [...new Set(found.map((f) => f.videoId))];
  const metas = uniqueIds.length ? await yt.videos(uniqueIds) : [];
  const byId = new Map(metas.map((m) => [m.id, m]));

  const stmts: D1PreparedStatement[] = [];
  let added = 0;
  for (const f of found) {
    const m = byId.get(f.videoId);
    if (!m) continue; // 削除・非公開の動画は候補にしない
    added++;
    stmts.push(
      env.DB.prepare(
        `INSERT INTO next_videos (source_video_id, video_id, title, channel_title, duration_seconds, position, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT DO NOTHING`,
      ).bind(f.source, f.videoId, m.title, m.channelTitle, m.durationSeconds, f.position, nowMs),
    );
  }
  for (const v of res.results) {
    stmts.push(env.DB.prepare("UPDATE videos SET next_extracted_at = ?2 WHERE id = ?1").bind(v.id, nowMs));
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return added;
}

export interface NextVideoItem {
  videoId: string;
  title: string | null;
  channelTitle: string | null;
  durationSeconds: number | null;
  sourceVideoId: string;
  sourceTitle: string | null;
}

/** まだ見ていない「次の動画」を、元の動画に最近触れた順に並べる */
export async function listNextVideos(db: D1Database, limit: number): Promise<NextVideoItem[]> {
  const res = await db
    .prepare(
      `SELECT n.video_id, n.title, n.channel_title, n.duration_seconds, n.source_video_id, s.title AS source_title,
              (SELECT MAX(occurred_at) FROM video_events e WHERE e.video_id = n.source_video_id) AS source_seen_at
       FROM next_videos n JOIN videos s ON s.id = n.source_video_id
       WHERE n.dismissed = 0
         AND NOT EXISTS (SELECT 1 FROM video_events e WHERE e.video_id = n.video_id)
       ORDER BY source_seen_at DESC, n.position ASC
       LIMIT ?1`,
    )
    .bind(limit * 2)
    .all<{
      video_id: string;
      title: string | null;
      channel_title: string | null;
      duration_seconds: number | null;
      source_video_id: string;
      source_title: string | null;
    }>();
  // 同じ動画が複数の元動画から挙がっていたら 1 つにまとめる
  const seen = new Set<string>();
  const out: NextVideoItem[] = [];
  for (const r of res.results) {
    if (seen.has(r.video_id)) continue;
    seen.add(r.video_id);
    out.push({
      videoId: r.video_id,
      title: r.title,
      channelTitle: r.channel_title,
      durationSeconds: r.duration_seconds,
      sourceVideoId: r.source_video_id,
      sourceTitle: r.source_title,
    });
    if (out.length >= limit) break;
  }
  return out;
}

export async function dismissNextVideo(db: D1Database, videoId: string): Promise<void> {
  await db.prepare("UPDATE next_videos SET dismissed = 1 WHERE video_id = ?1").bind(videoId).run();
}
