import { describe, expect, it } from "vitest";
import { recordEvents } from "../src/worker/videos/repo";
import { env, sessionCookie, workerFetch } from "./helpers";

describe("GET /api/videos", () => {
  it("requires a session", async () => {
    expect((await workerFetch("/api/videos")).status).toBe(401);
  });

  it("lists videos by the latest time they were seen, with all sources", async () => {
    await recordEvents(env.DB, [
      { videoId: "aaaaaaaaaaa", source: "like", occurredAt: 1000, title: "A" },
      { videoId: "bbbbbbbbbbb", source: "playlist", occurredAt: 3000, title: "B" },
      { videoId: "aaaaaaaaaaa", source: "capture", occurredAt: 5000 },
      { videoId: "ccccccccccc", source: "like", occurredAt: 2000, title: "C" },
    ]);
    const cookie = await sessionCookie();
    const res = await workerFetch("/api/videos?limit=2", { headers: { cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { videos: { id: string; lastSeenAt: number; sources: string[]; title: string }[] };
    expect(body.videos.map((v) => v.id)).toEqual(["aaaaaaaaaaa", "bbbbbbbbbbb"]);
    expect(body.videos[0]!.sources.sort()).toEqual(["capture", "like"]);
    expect(body.videos[0]!.title).toBe("A");

    const next = await workerFetch(`/api/videos?limit=2&before=${body.videos[1]!.lastSeenAt}`, { headers: { cookie } });
    const page2 = (await next.json()) as { videos: { id: string }[] };
    expect(page2.videos.map((v) => v.id)).toEqual(["ccccccccccc"]);
  });
});
