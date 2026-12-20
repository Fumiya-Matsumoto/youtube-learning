import { afterEach, describe, expect, it, vi } from "vitest";
import { saveGoogleTokens } from "../src/worker/auth/google";
import { syncYouTube } from "../src/worker/sync/youtube";
import { listNextVideos } from "../src/worker/videos/next";
import { recordEvents } from "../src/worker/videos/repo";
import { env, sessionCookie, workerFetch } from "./helpers";
import { fakeYouTube, mockYouTubeFetch } from "./youtube-mock";

afterEach(() => vi.restoreAllMocks());

describe("next videos from descriptions", () => {
  it("picks up linked videos I have not watched, with their titles", async () => {
    await saveGoogleTokens(env, "me@example.com", { access_token: "a", expires_in: 3600, refresh_token: "r", token_type: "Bearer" });
    const yt = fakeYouTube({
      likes: [{ videoId: "srcVideo001", addedAt: "2026-12-19T10:00:00Z" }],
      videos: {
        srcVideo001: {
          title: "Terraform 入門 前編",
          description: "後編 → https://youtu.be/nextVideo01\n前に見た https://youtu.be/seenVideo01\n消えた https://youtu.be/goneVideo01\n自分 https://youtu.be/srcVideo001",
        },
        nextVideo01: { title: "Terraform 入門 後編", duration: "PT25M" },
        seenVideo01: { title: "見た動画" },
      },
    });
    mockYouTubeFetch(yt);
    await recordEvents(env.DB, [{ videoId: "seenVideo01", source: "takeout", occurredAt: 1 }]);

    const r = await syncYouTube(env);
    expect(r.nextVideosAdded).toBe(2); // 後編と「前に見た」（削除済みと自分自身は除く）

    const list = await listNextVideos(env.DB, 10);
    expect(list).toEqual([
      {
        videoId: "nextVideo01",
        title: "Terraform 入門 後編",
        channelTitle: "Channel",
        durationSeconds: 1500,
        sourceVideoId: "srcVideo001",
        sourceTitle: "Terraform 入門 前編",
      },
    ]);

    const cookie = await sessionCookie();
    await workerFetch("/api/next/nextVideo01/dismiss", { method: "POST", headers: { cookie } });
    const after = await workerFetch("/api/next", { headers: { cookie } });
    expect(((await after.json()) as { videos: unknown[] }).videos).toHaveLength(0);
  });
});
