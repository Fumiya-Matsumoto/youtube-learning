/**
 * Google Takeout の YouTube 視聴履歴（watch-history.json）を読む。
 * 画面（ブラウザ）側で読み、必要な項目だけを小分けにしてサーバーへ送る。
 * 大きなファイルを Worker で読むと無料プランの CPU 時間に収まらないため。
 */

export interface TakeoutEntry {
  videoId: string;
  watchedAt: number;
  title: string;
  channelTitle: string;
}

export interface ParseOptions {
  /** これより前に見たものは取り込まない（UNIX ミリ秒） */
  sinceMs?: number;
  /** YouTube Music の再生も含める */
  includeMusic?: boolean;
}

export interface ParseResult {
  entries: TakeoutEntry[];
  skipped: { ads: number; music: number; removed: number; old: number };
}

interface RawEntry {
  header?: string;
  title?: string;
  titleUrl?: string;
  subtitles?: { name?: string; url?: string }[];
  time?: string;
  details?: { name?: string }[];
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function videoIdFromTakeoutUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const v = u.searchParams.get("v");
    if (v && VIDEO_ID.test(v)) return v;
    if (u.hostname === "youtu.be") {
      const id = u.pathname.slice(1);
      return VIDEO_ID.test(id) ? id : null;
    }
  } catch {
    // 壊れた URL は飛ばす
  }
  return null;
}

/** 「Watched ○○」「○○ を視聴しました」などの言い回しを外してタイトルだけにする */
export function cleanTakeoutTitle(title: string): string {
  return title
    .replace(/^Watched\s+/, "")
    .replace(/\s*を視聴しました$/, "")
    .replace(/^「(.*)」$/, "$1")
    .trim();
}

export function parseWatchHistory(json: unknown, opts: ParseOptions = {}): ParseResult {
  if (!Array.isArray(json)) throw new Error("watch-history.json の形式ではありません");
  const skipped = { ads: 0, music: 0, removed: 0, old: 0 };
  const entries: TakeoutEntry[] = [];
  for (const raw of json as RawEntry[]) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.details?.some((d) => /Google Ads|Google 広告/.test(d.name ?? ""))) {
      skipped.ads++;
      continue;
    }
    if (raw.header === "YouTube Music" && !opts.includeMusic) {
      skipped.music++;
      continue;
    }
    const videoId = videoIdFromTakeoutUrl(raw.titleUrl);
    const watchedAt = raw.time ? Date.parse(raw.time) : NaN;
    if (!videoId || Number.isNaN(watchedAt)) {
      skipped.removed++;
      continue;
    }
    if (opts.sinceMs !== undefined && watchedAt < opts.sinceMs) {
      skipped.old++;
      continue;
    }
    entries.push({
      videoId,
      watchedAt,
      title: cleanTakeoutTitle(raw.title ?? ""),
      channelTitle: raw.subtitles?.[0]?.name ?? "",
    });
  }
  return { entries, skipped };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** 1 回の送信で受け付ける件数 */
export const TAKEOUT_CHUNK_SIZE = 500;
