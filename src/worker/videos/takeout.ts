import type { Env } from "../env";
import { TAKEOUT_CHUNK_SIZE, type TakeoutEntry } from "../../shared/takeout";
import { getSyncState, recordEvents, setSyncState } from "./repo";

export const TAKEOUT_STATE_KEY = "takeout_import";
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

export interface TakeoutImportState {
  at: number;
  added: number;
  newestWatchedAt: number | null;
}

export class TakeoutValidationError extends Error {}

function validate(body: unknown): TakeoutEntry[] {
  const entries = (body as { entries?: unknown })?.entries;
  if (!Array.isArray(entries)) throw new TakeoutValidationError("entries must be an array");
  if (entries.length > TAKEOUT_CHUNK_SIZE) throw new TakeoutValidationError(`at most ${TAKEOUT_CHUNK_SIZE} entries per request`);
  return entries.map((e, i) => {
    const x = e as Record<string, unknown>;
    if (typeof x.videoId !== "string" || !VIDEO_ID.test(x.videoId)) throw new TakeoutValidationError(`entries[${i}].videoId`);
    if (typeof x.watchedAt !== "number" || !Number.isFinite(x.watchedAt)) throw new TakeoutValidationError(`entries[${i}].watchedAt`);
    return {
      videoId: x.videoId,
      watchedAt: Math.trunc(x.watchedAt),
      title: typeof x.title === "string" ? x.title.slice(0, 300) : "",
      channelTitle: typeof x.channelTitle === "string" ? x.channelTitle.slice(0, 200) : "",
    };
  });
}

/** 画面から小分けに送られてくる視聴履歴を登録する。同じ視聴（動画と時刻が同じ）は二重に入らない */
export async function importTakeoutChunk(env: Env, body: unknown, nowMs = Date.now()): Promise<{ added: number }> {
  const entries = validate(body);
  const added = await recordEvents(
    env.DB,
    entries.map((e) => ({
      videoId: e.videoId,
      source: "takeout" as const,
      occurredAt: e.watchedAt,
      title: e.title || undefined,
      channelTitle: e.channelTitle || undefined,
    })),
    nowMs,
  );
  const prev = await getSyncState<TakeoutImportState>(env.DB, TAKEOUT_STATE_KEY);
  const newest = entries.reduce<number | null>((m, e) => (m === null || e.watchedAt > m ? e.watchedAt : m), null);
  const state: TakeoutImportState = {
    at: nowMs,
    // 同じ取り込み（数分以内）の小分けは合計していく
    added: (prev && nowMs - prev.at < 10 * 60 * 1000 ? prev.added : 0) + added,
    newestWatchedAt: Math.max(prev?.newestWatchedAt ?? 0, newest ?? 0) || null,
  };
  await setSyncState(env.DB, TAKEOUT_STATE_KEY, state, nowMs);
  return { added };
}
