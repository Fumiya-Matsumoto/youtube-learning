import { afterEach, describe, expect, it, vi } from "vitest";
import { saveGoogleTokens } from "../src/worker/auth/google";
import { syncYouTube } from "../src/worker/sync/youtube";
import { env } from "./helpers";
import { fakeYouTube, mockYouTubeFetch } from "./youtube-mock";

afterEach(() => vi.restoreAllMocks());

async function connectGoogle() {
  await saveGoogleTokens(env, "me@example.com", { access_token: "a", expires_in: 3600, refresh_token: "r", token_type: "Bearer" });
}

function ids(n: number, prefix: string) {
  return Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(11 - prefix.length, "0")}`);
}

describe("syncYouTube", () => {
  it("records an error when Google is not connected", async () => {
    const result = await syncYouTube(env);
    expect(result.error).toMatch(/not connected/);
    const state = await env.DB.prepare("SELECT value FROM sync_state WHERE key = 'youtube_sync'").first<{ value: string }>();
    expect(JSON.parse(state!.value).error).toBeTruthy();
  });

  it("imports likes and the ラン用 playlist with metadata", async () => {
    await connectGoogle();
    const yt = fakeYouTube({
      likes: [
        { videoId: "likeVideo01", addedAt: "2026-12-19T10:00:00Z" },
        { videoId: "bothVideo01", addedAt: "2026-12-18T10:00:00Z" },
      ],
      playlists: [
        { id: "PLother", title: "あとで", items: [{ videoId: "otherVideo1", addedAt: "2026-12-01T00:00:00Z" }] },
        { id: "PLrun", title: "ラン用", items: [{ videoId: "bothVideo01", addedAt: "2026-12-17T10:00:00Z" }] },
      ],
      videos: {
        likeVideo01: { title: "Kubernetes 入門", duration: "PT30M", channelTitle: "Infra Ch" },
        bothVideo01: { title: "箱根駅伝 予想", duration: "PT1H", tags: ["駅伝"] },
      },
    });
    mockYouTubeFetch(yt);

    const result = await syncYouTube(env);
    expect(result).toMatchObject({ likesAdded: 2, runPlaylistAdded: 1, runPlaylistFound: true, metadataFetched: 2 });
    expect(result.error).toBeUndefined();

    const videos = await env.DB.prepare("SELECT id, title, duration_seconds, tags FROM videos ORDER BY id").all();
    expect(videos.results).toEqual([
      { id: "bothVideo01", title: "箱根駅伝 予想", duration_seconds: 3600, tags: '["駅伝"]' },
      { id: "likeVideo01", title: "Kubernetes 入門", duration_seconds: 1800, tags: "[]" },
    ]);
    const other = await env.DB.prepare("SELECT COUNT(*) AS n FROM videos WHERE id = 'otherVideo1'").first<{ n: number }>();
    expect(other?.n).toBe(0);

    // 2 回目は何も増えない
    const again = await syncYouTube(env);
    expect(again).toMatchObject({ likesAdded: 0, runPlaylistAdded: 0, metadataFetched: 0 });
  });

  it("backfills many likes the first time, then stops at already-known pages", async () => {
    await connectGoogle();
    const likeIds = ids(120, "L");
    const yt = fakeYouTube({
      likes: likeIds.map((id, i) => ({ videoId: id, addedAt: new Date(Date.UTC(2026, 11, 1) - i * 60_000).toISOString() })),
      videos: Object.fromEntries(likeIds.map((id) => [id, { title: id }])),
    });
    mockYouTubeFetch(yt);

    const first = await syncYouTube(env);
    expect(first.likesAdded).toBe(120);
    expect(first.metadataFetched).toBe(120);

    // 新しい高評価が 1 件増えた状態で 2 回目を走らせると、1 ページ目で止まる
    yt.likes.unshift({ videoId: "Lnewnewnew1", addedAt: "2026-12-20T00:00:00Z" });
    yt.videos["Lnewnewnew1"] = { title: "new" };
    yt.calls.length = 0;
    const second = await syncYouTube(env);
    expect(second.likesAdded).toBe(1);
    const likePageCalls = yt.calls.filter((c) => c.includes("playlistItems") && c.includes("playlistId=LL"));
    expect(likePageCalls.length).toBe(2); // 1 ページ目は新規あり、2 ページ目で新規 0 → 停止
  });

  it("notes when the ラン用 playlist does not exist", async () => {
    await connectGoogle();
    mockYouTubeFetch(fakeYouTube());
    const result = await syncYouTube(env);
    expect(result).toMatchObject({ runPlaylistFound: false, likesAdded: 0 });
  });
});
