import { parseIsoDuration } from "./url";

const API = "https://www.googleapis.com/youtube/v3";

export class YouTubeApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "YouTubeApiError";
  }
}

export interface PlaylistItem {
  videoId: string;
  /** プレイリストに追加された時刻（高評価リストなら高評価した時刻） */
  addedAt: number;
  title: string;
}

export interface VideoMetadata {
  id: string;
  title: string;
  description: string;
  channelId: string;
  channelTitle: string;
  tags: string[];
  durationSeconds: number | null;
  publishedAt: number | null;
}

export interface Playlist {
  id: string;
  title: string;
  itemCount: number;
}

type Page<T> = { items?: T[]; nextPageToken?: string };

export class YouTubeClient {
  constructor(private readonly accessToken: string) {}

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(`${API}/${path}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url, { headers: { authorization: `Bearer ${this.accessToken}` } });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new YouTubeApiError(res.status, `YouTube ${path} failed: ${res.status} ${body.slice(0, 300)}`);
    }
    return (await res.json()) as T;
  }

  /** 高評価した動画のプレイリスト ID（通常は "LL"） */
  async likesPlaylistId(): Promise<string> {
    const res = await this.get<Page<{ contentDetails?: { relatedPlaylists?: { likes?: string } } }>>("channels", {
      part: "contentDetails",
      mine: "true",
    });
    return res.items?.[0]?.contentDetails?.relatedPlaylists?.likes || "LL";
  }

  async myPlaylists(): Promise<Playlist[]> {
    const out: Playlist[] = [];
    let pageToken: string | undefined;
    do {
      const res = await this.get<
        Page<{ id: string; snippet?: { title?: string }; contentDetails?: { itemCount?: number } }>
      >("playlists", {
        part: "snippet,contentDetails",
        mine: "true",
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
      for (const p of res.items ?? []) {
        out.push({ id: p.id, title: p.snippet?.title ?? "", itemCount: p.contentDetails?.itemCount ?? 0 });
      }
      pageToken = res.nextPageToken;
    } while (pageToken);
    return out;
  }

  /**
   * プレイリストの中身を 1 ページ（最大 50 件）ずつ返す。
   * 削除済み・非公開になった動画は飛ばす。
   */
  async *playlistItemPages(playlistId: string, maxPages: number): AsyncGenerator<PlaylistItem[]> {
    let pageToken: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const res = await this.get<
        Page<{
          snippet?: { publishedAt?: string; title?: string; resourceId?: { videoId?: string } };
          contentDetails?: { videoId?: string };
          status?: { privacyStatus?: string };
        }>
      >("playlistItems", {
        part: "snippet,contentDetails,status",
        playlistId,
        maxResults: "50",
        ...(pageToken ? { pageToken } : {}),
      });
      const items: PlaylistItem[] = [];
      for (const it of res.items ?? []) {
        const videoId = it.contentDetails?.videoId ?? it.snippet?.resourceId?.videoId;
        const title = it.snippet?.title ?? "";
        if (!videoId) continue;
        if (it.status?.privacyStatus === "private" || title === "Deleted video" || title === "Private video") continue;
        const addedAt = it.snippet?.publishedAt ? Date.parse(it.snippet.publishedAt) : Date.now();
        items.push({ videoId, addedAt: Number.isNaN(addedAt) ? Date.now() : addedAt, title });
      }
      yield items;
      pageToken = res.nextPageToken;
      if (!pageToken) return;
    }
  }

  /** 動画の詳細（最大 50 件ずつまとめて取る） */
  async videos(ids: string[]): Promise<VideoMetadata[]> {
    const out: VideoMetadata[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const res = await this.get<
        Page<{
          id: string;
          snippet?: {
            title?: string;
            description?: string;
            channelId?: string;
            channelTitle?: string;
            tags?: string[];
            publishedAt?: string;
          };
          contentDetails?: { duration?: string };
        }>
      >("videos", { part: "snippet,contentDetails", id: chunk.join(","), maxResults: "50" });
      for (const v of res.items ?? []) {
        const published = v.snippet?.publishedAt ? Date.parse(v.snippet.publishedAt) : NaN;
        out.push({
          id: v.id,
          title: v.snippet?.title ?? "",
          description: v.snippet?.description ?? "",
          channelId: v.snippet?.channelId ?? "",
          channelTitle: v.snippet?.channelTitle ?? "",
          tags: v.snippet?.tags ?? [],
          durationSeconds: parseIsoDuration(v.contentDetails?.duration),
          publishedAt: Number.isNaN(published) ? null : published,
        });
      }
    }
    return out;
  }
}
