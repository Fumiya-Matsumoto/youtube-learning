import type { Env } from "../env";
import { getGoogleAccessToken } from "../auth/google";
import { YouTubeClient } from "../youtube/client";
import { extractNextVideos } from "../videos/next";
import {
  getSyncState,
  recordEvents,
  saveMetadata,
  setSyncState,
  videoIdsMissingMetadata,
  type NewEvent,
} from "../videos/repo";

export const DEFAULT_RUN_PLAYLIST_TITLE = "ラン用";
export const SYNC_STATE_KEY = "youtube_sync";
const LIKES_BACKFILLED_KEY = "youtube_likes_backfilled";

export interface SyncResult {
  at: number;
  likesAdded: number;
  runPlaylistAdded: number;
  runPlaylistFound: boolean;
  metadataFetched: number;
  nextVideosAdded: number;
  error?: string;
}

/** 初回はさかのぼれるだけ取り、2 回目以降は新しい分だけ見る */
const FIRST_SYNC_LIKE_PAGES = 20; // 最大 1,000 件
const INCREMENTAL_LIKE_PAGES = 4;
const RUN_PLAYLIST_PAGES = 10;
const METADATA_BATCH = 500; // Takeout で大量に入ったときも数回の同期で追いつく

export async function syncYouTube(env: Env, nowMs = Date.now()): Promise<SyncResult> {
  const result: SyncResult = {
    at: nowMs,
    likesAdded: 0,
    runPlaylistAdded: 0,
    runPlaylistFound: false,
    metadataFetched: 0,
    nextVideosAdded: 0,
  };
  try {
    const yt = new YouTubeClient(await getGoogleAccessToken(env, nowMs));

    // 高評価：新しい順に並んでいるので、新しい記録が 1 件もないページが来たら止める
    const likesId = await yt.likesPlaylistId();
    const firstRun = !(await getSyncState<boolean>(env.DB, LIKES_BACKFILLED_KEY));
    for await (const page of yt.playlistItemPages(likesId, firstRun ? FIRST_SYNC_LIKE_PAGES : INCREMENTAL_LIKE_PAGES)) {
      const events: NewEvent[] = page.map((it) => ({
        videoId: it.videoId,
        source: "like",
        occurredAt: it.addedAt,
        title: it.title,
      }));
      const added = await recordEvents(env.DB, events, nowMs);
      result.likesAdded += added;
      if (!firstRun && added === 0) break;
    }
    if (firstRun) await setSyncState(env.DB, LIKES_BACKFILLED_KEY, true, nowMs);

    // 「ラン用」リスト：並び順が自由なので毎回全部見る（数十件の想定）
    const title = (env.RUN_PLAYLIST_TITLE || DEFAULT_RUN_PLAYLIST_TITLE).trim();
    const playlist = (await yt.myPlaylists()).find((p) => p.title.trim() === title);
    if (playlist) {
      result.runPlaylistFound = true;
      for await (const page of yt.playlistItemPages(playlist.id, RUN_PLAYLIST_PAGES)) {
        result.runPlaylistAdded += await recordEvents(
          env.DB,
          page.map((it) => ({ videoId: it.videoId, source: "playlist", occurredAt: it.addedAt, title: it.title })),
          nowMs,
        );
      }
    }

    result.metadataFetched = await fetchMissingMetadata(env, yt, nowMs);
    result.nextVideosAdded = await extractNextVideos(env, yt, nowMs);
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    console.error("YouTube sync failed", err);
  }
  await setSyncState(env.DB, SYNC_STATE_KEY, result, nowMs);
  return result;
}

/** タイトルや概要欄などの詳細がまだない動画について、YouTube から取ってくる */
export async function fetchMissingMetadata(env: Env, yt: YouTubeClient, nowMs = Date.now()): Promise<number> {
  const ids = await videoIdsMissingMetadata(env.DB, METADATA_BATCH);
  if (ids.length === 0) return 0;
  const metas = await yt.videos(ids);
  await saveMetadata(env.DB, ids, metas, nowMs);
  return metas.length;
}
